/**
 * Migra as referências de uma conta excluída (UID antigo) para a conta recriada com o
 * mesmo e-mail (UID novo). Por padrão apenas SIMULA; só grava com --apply.
 *
 *   node scripts/migrate-user-uid.mjs --project=<id> --old-uid=<uid> --new-uid=<uid> \
 *       [--database=default] [--bucket=<bucket do Storage>] [--apply --backup-dir=<fora do repositório>]
 *
 * --delete-old          fase final, em execução separada: apaga só users/{UID antigo}
 * --rollback=<arquivo>  desfaz a partir de um backup (simula sem --apply)
 *
 * O script NÃO designa privilégio: `role` e `roles` do perfil antigo não são copiados.
 * O ADMIN master é reconhecido pelo app, pelo e-mail configurado na instalação.
 * Confirme que a versão publicada do app e das regras faz esse reconhecimento.
 *
 * Perfil: os campos preenchidos do perfil antigo prevalecem (conflitos vão ao relatório),
 * menos photoURL (só preenche se vazio) e createdAt (fica o mais antigo). Por isso, rode a
 * migração antes de editar o perfil novo: repetir depois da edição devolve o valor antigo.
 *
 * Storage: só é verificado com --bucket. Copia profiles/{antigo}/** e não apaga nada.
 *
 * Saída: 0 ok; 1 erro ou validação recusada; 2 parada que exige decisão (circuits.overseerId).
 *
 * Credenciais: Application Default Credentials / GOOGLE_APPLICATION_CREDENTIALS
 * (ou FIRESTORE_EMULATOR_HOST e FIREBASE_AUTH_EMULATOR_HOST para o emulador).
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join, relative, resolve, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, DocumentReference, FieldValue, GeoPoint, Timestamp } from 'firebase-admin/firestore';

const BATCH_SIZE = 450;
const PROFILE_FIELDS = ['name', 'congregationId', 'circuitId', 'circuitCode', 'permissions', 'preferences', 'notificationsEnabled', 'photoURL', 'createdAt'];
// Histórico: não migra, só conta
const HISTORY_COLLECTIONS = ['closed_service_years', 'system_logs', 'security_logs', 'lgpd_logs', 'shared_list_snapshots'];

class Abort extends Error {
    constructor(message, code = 1) {
        super(message);
        this.code = code;
    }
}

// ---------------------------------------------------------------- argumentos

function parseArgs(argv) {
    const values = ['project', 'old-uid', 'new-uid', 'database', 'bucket', 'backup-dir', 'rollback'];
    const flags = ['apply', 'delete-old'];
    const args = {};
    for (const raw of argv) {
        const match = raw.match(/^--([a-z-]+)(?:=(.*))?$/s);
        const [, name, value] = match ?? [];
        if (values.includes(name) && value) args[name] = value;
        else if (flags.includes(name) && value === undefined) args[name] = true;
        // Um erro de digitação (--delet-old) não pode cair em outra operação
        else throw new Abort(`Argumento inválido: ${raw}`);
    }
    for (const name of ['project', 'old-uid', 'new-uid']) {
        if (!args[name]) throw new Abort('Uso: node scripts/migrate-user-uid.mjs --project=<id> --old-uid=<uid> --new-uid=<uid> [--apply --backup-dir=<dir>] [--delete-old | --rollback=<arquivo>]');
    }
    for (const name of ['old-uid', 'new-uid']) {
        if (args[name].includes('/') || args[name].length < 4) throw new Abort(`--${name} inválido.`);
    }
    if (args['old-uid'] === args['new-uid']) throw new Abort('Os UIDs antigo e novo são iguais.');
    if (args.rollback && args['delete-old']) throw new Abort('--rollback e --delete-old não se combinam.');
    if (args.apply && !args['backup-dir']) throw new Abort('--apply exige --backup-dir (fora do repositório).');
    return args;
}

/** Caminho real, mesmo que as últimas partes ainda não existam. */
function realPath(path) {
    const absolute = resolve(path);
    if (existsSync(absolute)) return realpathSync(absolute);
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(realPath(parent), basename(absolute));
}

function checkBackupDir(dir) {
    const repo = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
    const target = realPath(dir);
    const rel = relative(repo, target);
    const outside = rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    if (!outside) throw new Abort('O diretório de backup está dentro do repositório.');
    return target;
}

// ---------------------------------------------------------------- serialização

const isPlainObject = v => v !== null && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v));

function encode(value) {
    if (value instanceof Timestamp) return { __type: 'timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
    if (value instanceof GeoPoint) return { __type: 'geopoint', latitude: value.latitude, longitude: value.longitude };
    if (value instanceof DocumentReference) return { __type: 'ref', path: value.path };
    if (value instanceof Uint8Array) return { __type: 'bytes', base64: Buffer.from(value).toString('base64') };
    if (typeof value === 'number' && !Number.isFinite(value)) return { __type: 'number', value: String(value) };
    if (Array.isArray(value)) return value.map(encode);
    if (value !== null && typeof value === 'object') {
        const map = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)]));
        return '__type' in value ? { __type: 'map', value: map } : map;
    }
    return value;
}

function decode(value, db) {
    if (Array.isArray(value)) return value.map(v => decode(v, db));
    if (value === null || typeof value !== 'object') return value;
    const map = object => Object.fromEntries(Object.entries(object).map(([k, v]) => [k, decode(v, db)]));
    switch (value.__type) {
        case 'timestamp': return new Timestamp(value.seconds, value.nanoseconds);
        case 'geopoint': return new GeoPoint(value.latitude, value.longitude);
        case 'ref': return db.doc(value.path);
        case 'bytes': return Buffer.from(value.base64, 'base64');
        case 'number': return Number(value.value);
        case 'map': return map(value.value);
        default: return map(value);
    }
}

/** Forma canônica (chaves ordenadas) para comparar documentos já codificados. */
const canonical = value => JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
const same = (a, b) => canonical(encode(a)) === canonical(encode(b));

// ---------------------------------------------------------------- varredura

async function scan(collections, docs = []) {
    for (const collection of collections) {
        // listDocuments inclui documentos inexistentes que têm subcoleções
        const refs = await collection.listDocuments();
        for (let i = 0; i < refs.length; i += 100) {
            const chunk = refs.slice(i, i + 100);
            const [snaps, subs] = await Promise.all([
                collection.firestore.getAll(...chunk),
                Promise.all(chunk.map(ref => ref.listCollections()))
            ]);
            docs.push(...snaps);
            await scan(subs.flat(), docs);
        }
    }
    return docs;
}

/** Todas as ocorrências do UID em chaves, valores e referências. */
function findUid(value, uid, path = [], hits = []) {
    if (typeof value === 'string') {
        if (value.includes(uid)) hits.push({ path, value });
    } else if (value instanceof DocumentReference) {
        if (value.path.includes(uid)) hits.push({ path, value: value.path });
    } else if (Array.isArray(value)) {
        value.forEach((v, i) => findUid(v, uid, [...path, i], hits));
    } else if (isPlainObject(value)) {
        for (const [key, v] of Object.entries(value)) {
            if (key.includes(uid)) hits.push({ path: [...path, key], value: null, isKey: true });
            findUid(v, uid, [...path, key], hits);
        }
    }
    return hits;
}

// O relatório não leva e-mail nem nome: chave ou ID com essa cara é omitido
const safe = text => (/[@\s]/.test(text) ? '<omitido>' : text);
const safePath = path => path.split('/').map(safe).join('/');
const fieldName = path => path.reduce((out, p) => (typeof p === 'number' ? `${out}[${p}]` : `${out}${out ? '.' : ''}${safe(p)}`), '');

function classify(docPath, hit, oldUid, newUid) {
    const seg = docPath.split('/');
    const [root] = seg;
    if (HISTORY_COLLECTIONS.includes(root) || (root === 'addresses' && seg[2] === 'history')) return 'history';
    if (seg.length !== 2) return 'unknown';
    if (root === 'users' && seg[1] === oldUid) return 'profile';
    const field = fieldName(hit.path);
    // avatars/{antigo} não é apagado: o endereço da foto continua válido
    if (root === 'users' && seg[1] === newUid && field === 'photoURL') return 'kept';
    if (hit.isKey || hit.value !== oldUid) return 'unknown';
    const known = {
        shared_lists: /^(assignedTo|createdBy)$/,
        territories: /^(assignedTo|assignedToUsers\[\d+\])$/,
        visits: /^userId$/,
        addresses: /^lastVisitedBy$/,
        witnessing_points: /^activeUsers\[\d+\]\.(uid|id)$/,
        bug_reports: /^userId$/
    };
    if (root === 'circuits' && field === 'overseerId') return 'stop';
    return known[root]?.test(field) ? 'migrate' : 'unknown';
}

// ---------------------------------------------------------------- plano

const isEmpty = v => v === undefined || v === null || v === '' ||
    (Array.isArray(v) && v.length === 0) || (isPlainObject(v) && Object.keys(v).length === 0);

const millis = v => (v instanceof Timestamp ? v.toMillis() : Date.parse(v));

/** Mapas (permissões, preferências): o antigo prevalece; chaves que só o novo tem ficam. */
function mergeValue(oldValue, newValue) {
    if (isEmpty(oldValue)) return newValue;
    if (!isPlainObject(oldValue) || !isPlainObject(newValue)) return oldValue;
    const out = { ...newValue };
    for (const [key, value] of Object.entries(oldValue)) out[key] = mergeValue(value, newValue[key]);
    return out;
}

function mergeProfile(oldData, newData) {
    const changes = {};
    const conflicts = [];
    for (const field of PROFILE_FIELDS) {
        const before = newData[field];
        let after = before;
        if (isEmpty(oldData[field])) continue;
        if (field === 'photoURL') {
            if (isEmpty(before)) after = oldData[field];
        } else if (field === 'createdAt') {
            if (isEmpty(before) || millis(oldData[field]) < millis(before)) after = oldData[field];
        } else {
            after = mergeValue(oldData[field], before);
        }
        if (!isEmpty(before) && !same(before, oldData[field]) && field !== 'createdAt') {
            conflicts.push({ field, kept: same(after, before) ? 'novo' : same(after, oldData[field]) ? 'antigo' : 'combinado' });
        }
        if (!same(before, after)) changes[field] = after;
    }
    return { changes, conflicts };
}

async function buildPlan(db, { oldUid, newUid, email }) {
    const snaps = await scan(await db.listCollections());
    const byPath = new Map(snaps.filter(s => s.exists).map(s => [s.ref.path, s]));
    const oldProfile = byPath.get(`users/${oldUid}`);
    const newProfile = byPath.get(`users/${newUid}`);

    const report = { history: {}, unknown: [], stop: [], conflicts: [], kept: [], warnings: [] };
    const migrate = new Map(); // caminho -> snapshot

    for (const snap of snaps) {
        const path = snap.ref.path;
        const hits = snap.exists ? findUid(snap.data(), oldUid) : [];
        if (path.split('/').some(s => s.includes(oldUid))) hits.push({ path: ['(id do documento)'], value: null, isKey: true });
        for (const hit of hits) {
            const kind = classify(path, hit, oldUid, newUid);
            const item = { path: safePath(path), field: fieldName(hit.path) };
            if (kind === 'history') {
                const group = path.startsWith('addresses/') ? 'addresses/history' : path.split('/')[0];
                report.history[group] = (report.history[group] ?? 0) + 1;
            } else if (kind === 'migrate') migrate.set(path, snap);
            else if (kind !== 'profile') report[kind].push(item);
        }
    }

    const oldName = oldProfile?.data().name;
    const activeItems = new Set([...byPath.values()]
        .filter(s => s.ref.parent.path === 'shared_lists' && s.data().status === 'active' && [oldUid, newUid].includes(s.data().assignedTo))
        .flatMap(s => s.data().items ?? []));

    const operations = [];
    const swap = v => (v === oldUid ? newUid : v);

    for (const [path, snap] of migrate) {
        const data = snap.data();
        const [root, id] = path.split('/');
        const changes = {};
        const actions = {};
        const set = (field, value, action) => {
            changes[field] = value;
            actions[field] = action;
        };

        if (root === 'shared_lists') {
            if (data.createdBy === oldUid) set('createdBy', newUid, 'migrar');
            if (data.assignedTo === oldUid) {
                set('assignedTo', newUid, 'migrar');
                if (isEmpty(data.assignedName)) {
                    if (isEmpty(oldName)) report.warnings.push(`${safePath(path)}: assignedName vazio e perfil antigo sem nome`);
                    else set('assignedName', oldName, 'preencher com o nome do perfil antigo');
                }
            }
        } else if (root === 'territories') {
            const active = activeItems.has(id);
            const action = active ? 'migrar (cartão ativo)' : 'limpar (sem cartão ativo)';
            if (data.assignedTo === oldUid) set('assignedTo', active ? newUid : null, action);
            if (Array.isArray(data.assignedToUsers) && data.assignedToUsers.includes(oldUid)) {
                const users = active ? data.assignedToUsers.map(swap) : data.assignedToUsers.filter(u => u !== oldUid);
                set('assignedToUsers', [...new Set(users)], action);
            }
        } else if (root === 'witnessing_points') {
            const hasNew = data.activeUsers.some(u => u?.uid === newUid || u?.id === newUid);
            const users = data.activeUsers.flatMap(user => {
                if (user?.uid !== oldUid && user?.id !== oldUid) return [user];
                if (hasNew) return []; // evita a mesma pessoa duas vezes
                return [{ ...user, ...(user.uid === oldUid ? { uid: newUid } : {}), ...(user.id === oldUid ? { id: newUid } : {}) }];
            });
            const seen = new Set();
            set('activeUsers', users.filter(u => {
                if (u?.uid !== newUid && u?.id !== newUid) return true;
                return !seen.has(newUid) && !!seen.add(newUid);
            }), 'migrar');
        } else {
            const field = { visits: 'userId', addresses: 'lastVisitedBy', bug_reports: 'userId' }[root];
            set(field, newUid, 'migrar');
        }

        if (Object.keys(changes).length) operations.push({ type: 'update', snap, path, changes, actions });
    }

    if (oldProfile) {
        const { changes, conflicts } = mergeProfile(oldProfile.data(), newProfile?.data() ?? {});
        report.conflicts.push(...conflicts);
        const path = `users/${newUid}`;
        const actions = Object.fromEntries(Object.keys(changes).map(f => [f, 'copiar do perfil antigo']));
        if (!newProfile) {
            const data = { email, ...changes };
            operations.unshift({ type: 'create', path, changes: data, actions: { ...actions, email: 'criar com o e-mail da conta' } });
        } else if (Object.keys(changes).length) {
            operations.unshift({ type: 'update', snap: newProfile, path, changes, actions });
        }
    } else {
        report.warnings.push('Sem perfil antigo: nada a mesclar e e-mail do perfil antigo não conferido');
    }

    return { operations, report, oldProfile };
}

// ---------------------------------------------------------------- Storage

async function planStorage(app, bucketName, { oldUid, newUid }) {
    if (!bucketName) return { checked: false, reason: 'sem --bucket' };
    try {
        const { getStorage } = await import('firebase-admin/storage');
        const bucket = getStorage(app).bucket(bucketName);
        const list = async prefix => (await bucket.getFiles({ prefix }))[0].map(f => f.name);
        const avatars = (await list(`avatars/${oldUid}`)).filter(n => n === `avatars/${oldUid}` || /^[./]/.test(n.slice(`avatars/${oldUid}`.length)));
        const profiles = await list(`profiles/${oldUid}/`);
        const existing = new Set(await list(`profiles/${newUid}/`));
        const copies = profiles
            .map(from => ({ from, to: `profiles/${newUid}/${from.slice(`profiles/${oldUid}/`.length)}` }))
            .filter(c => !existing.has(c.to));
        return { checked: true, bucket, bucketName, avatars, profiles, copies };
    } catch (error) {
        return { checked: false, reason: `falha ao listar (${error.code ?? error.name})` };
    }
}

function printStorage(storage, { oldUid, newUid }) {
    console.log('\nStorage:');
    if (!storage.checked) {
        console.log(`  NÃO VERIFICADO (${storage.reason}). A migração do Firestore não depende disto.`);
        console.log(`  Com --bucket: lista avatars/${oldUid} e profiles/${oldUid}/**, copia profiles/ para ${newUid} e não apaga nada.`);
        return;
    }
    console.log(`  avatars/ do UID antigo: ${storage.avatars.length} (mantidos)`);
    for (const name of storage.avatars) console.log(`    ${safePath(name)}`);
    console.log(`  profiles/ do UID antigo: ${storage.profiles.length}; a copiar: ${storage.copies.length}`);
    for (const c of storage.copies) console.log(`    copiar ${safePath(c.from)} -> ${safePath(c.to)}`);
}

// ---------------------------------------------------------------- backup e gravação

function writeSecure(file, content) {
    const fd = openSync(file, 'wx', 0o600);
    try {
        writeFileSync(fd, content);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    if (readFileSync(file, 'utf8') !== content) throw new Abort('O backup gravado não confere. Nada foi alterado.');
}

/** Grava e confere o backup ANTES de qualquer alteração. */
function saveBackup(dir, meta, operations, storage) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const backup = {
        version: 1,
        ...meta,
        createdAt: new Date().toISOString(),
        entries: operations.map(op => ({
            path: op.path,
            type: op.type,
            before: op.type === 'create' ? null : encode(op.snap.data()),
            after: op.type === 'delete' ? null : encode(op.changes)
        })),
        storage: storage?.checked ? { bucket: storage.bucketName, copied: [] } : null
    };
    const file = join(dir, `migrate-uid-${meta.operation}-${backup.createdAt.replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}.json`);
    writeSecure(file, JSON.stringify(backup, null, 2));
    console.log(`\nBackup gravado e conferido: ${file}`);
    return { file, backup };
}

async function commit(db, writes) {
    for (let i = 0; i < writes.length; i += BATCH_SIZE) {
        const batch = db.batch();
        for (const write of writes.slice(i, i + BATCH_SIZE)) write(batch);
        try {
            await batch.commit();
        } catch (error) {
            throw new Abort(`Falha ao gravar (código ${error.code}). ${i} gravação(ões) já confirmadas; as demais não foram feitas. Rode a simulação de novo.`);
        }
    }
}

const toWrite = db => op => batch => {
    const ref = db.doc(op.path);
    if (op.type === 'create') batch.create(ref, op.changes);
    else if (op.type === 'update') batch.update(ref, op.changes, { lastUpdateTime: op.snap.updateTime });
    else batch.delete(ref, { lastUpdateTime: op.snap.updateTime });
};

function printReport({ operations, report }) {
    console.log('\nAlterações:');
    const counts = {};
    for (const op of operations) {
        for (const [field, action] of Object.entries(op.actions)) {
            console.log(`  ${safePath(op.path)} | ${safe(field)} | ${action}`);
            const key = `${op.path.split('/')[0]}.${field}`;
            counts[key] = (counts[key] ?? 0) + 1;
        }
    }
    console.log(`Total: ${operations.length} documento(s)`);
    for (const [key, n] of Object.entries(counts).sort()) console.log(`  ${key}: ${n}`);

    const history = Object.entries(report.history);
    console.log(`\nHistórico mantido (ocorrências): ${history.reduce((sum, [, n]) => sum + n, 0)}`);
    for (const [group, n] of history.sort()) console.log(`  ${group}: ${n}`);

    console.log(`\nConflitos no perfil: ${report.conflicts.length}`);
    for (const c of report.conflicts) console.log(`  ${c.field}: valores diferentes; fica o ${c.kept}`);
    console.log(`\nOcorrências desconhecidas (NÃO alteradas): ${report.unknown.length}`);
    for (const u of report.unknown) console.log(`  ${u.path} | ${u.field}`);
    for (const k of report.kept) console.log(`Referência mantida: ${k.path} | ${k.field}`);
    for (const w of report.warnings) console.log(`Aviso: ${w}`);
}

function stopIfOverseer({ report }) {
    if (!report.stop.length) return;
    console.log('\nPARADA: há circuito com overseerId igual ao UID antigo. Nada foi gravado.');
    for (const s of report.stop) console.log(`  ${s.path} | ${s.field}`);
    throw new Abort('Leve ao Paulo para decidir sobre o circuits.overseerId antes de continuar.', 2);
}

// ---------------------------------------------------------------- operações

async function validateAccounts(auth, { oldUid, newUid }) {
    const find = uid => auth.getUser(uid).catch(error => {
        if (error.code === 'auth/user-not-found') return null;
        throw error;
    });
    const [oldAccount, newAccount] = await Promise.all([find(oldUid), find(newUid)]);
    if (!newAccount) throw new Abort('O UID novo não existe no Authentication.');
    if (oldAccount) throw new Abort('O UID antigo ainda existe no Authentication.');
    if (!newAccount.email) throw new Abort('A conta nova não tem e-mail.');
    if (!newAccount.emailVerified) throw new Abort('O e-mail da conta nova não está verificado.');
    return newAccount.email.trim().toLowerCase();
}

function checkProfileEmail(oldProfile, email) {
    const stored = oldProfile?.data().email;
    if (stored && String(stored).trim().toLowerCase() !== email) {
        throw new Abort('O e-mail do perfil antigo difere do e-mail da conta nova.');
    }
}

async function migrate({ app, db, args, ids, email, dir }) {
    const plan = await buildPlan(db, { ...ids, email });
    checkProfileEmail(plan.oldProfile, email);
    stopIfOverseer(plan);
    printReport(plan);
    const storage = await planStorage(app, args.bucket, ids);
    printStorage(storage, ids);

    const copies = storage.checked ? storage.copies : [];
    if (!args.apply) return console.log('\nSimulação: nada foi gravado. Use --apply --backup-dir=<dir> para gravar.');
    if (!plan.operations.length && !copies.length) return console.log('\nSem alterações a fazer.');

    const { file, backup } = saveBackup(dir, { operation: 'migrate', project: args.project, database: args.database, ...ids }, plan.operations, storage);
    await commit(db, plan.operations.map(toWrite(db)));
    console.log(`Gravado: ${plan.operations.length} documento(s) no Firestore.`);

    for (const { from, to } of copies) {
        try {
            // ifGenerationMatch 0: nunca sobrescreve um objeto existente
            await storage.bucket.file(from).copy(storage.bucket.file(to), { preconditionOpts: { ifGenerationMatch: 0 } });
            backup.storage.copied.push(to);
            const temp = `${file}.tmp-${randomBytes(3).toString('hex')}`;
            writeSecure(temp, JSON.stringify(backup, null, 2));
            renameSync(temp, file);
        } catch (error) {
            console.log(`Storage: falha ao copiar ${safePath(from)} (${error.code ?? error.name}).`);
        }
    }
    if (copies.length) console.log(`Storage: ${backup.storage.copied.length} de ${copies.length} objeto(s) copiado(s).`);
}

async function deleteOld({ db, args, ids, email, dir }) {
    const plan = await buildPlan(db, { ...ids, email });
    const { oldProfile } = plan;
    if (!oldProfile) return console.log('users/{UID antigo} não existe: nada a apagar.');
    checkProfileEmail(oldProfile, email);
    stopIfOverseer(plan);

    // O perfil antigo é a fonte do merge e do assignedName: só sai com a migração concluída
    const pending = plan.operations.filter(op => op.path !== `users/${ids.newUid}` ||
        op.type === 'create' || Object.keys(op.changes).some(f => isEmpty(op.snap.data()[f])));
    if (pending.length) throw new Abort(`A migração não está concluída (${pending.length} documento(s) pendente(s)). Rode a migração antes.`);

    console.log(`Apagar: users/${ids.oldUid}`);
    if (plan.report.unknown.length) console.log(`Aviso: ${plan.report.unknown.length} ocorrência(s) desconhecida(s) continuam apontando para o UID antigo.`);
    if (!args.apply) return console.log('Simulação: nada foi apagado. Use --apply --backup-dir=<dir> para apagar.');

    const operation = { type: 'delete', path: oldProfile.ref.path, snap: oldProfile };
    saveBackup(dir, { operation: 'delete-old', project: args.project, database: args.database, ...ids }, [operation]);
    await commit(db, [toWrite(db)(operation)]);
    console.log('Gravado: perfil antigo apagado.');
}

async function rollback({ app, db, args, ids, dir }) {
    const backup = JSON.parse(readFileSync(args.rollback, 'utf8'));
    const expected = { version: 1, project: args.project, database: args.database, ...ids };
    for (const [key, value] of Object.entries(expected)) {
        if (backup[key] !== value) throw new Abort(`O backup não corresponde aos parâmetros informados (${key}).`);
    }

    const operations = [];
    const manual = [];
    let unchanged = 0;
    for (const entry of backup.entries) {
        const snap = await db.doc(entry.path).get();
        const current = snap.exists ? canonical(encode(snap.data())) : null;
        const before = entry.before === null ? null : canonical(entry.before);
        const after = entry.type === 'delete' ? null : canonical({ ...entry.before, ...entry.after });

        if (current === before) unchanged++;
        else if (current !== after) manual.push(entry.path);
        else if (entry.type === 'delete') operations.push({ type: 'create', path: entry.path, changes: decode(entry.before, db), label: 'recriar' });
        else if (entry.type === 'create') operations.push({ type: 'delete', path: entry.path, snap, label: 'apagar (criado pelo script)' });
        else {
            const changes = Object.fromEntries(Object.keys(entry.after).map(field =>
                [field, field in entry.before ? decode(entry.before[field], db) : FieldValue.delete()]));
            operations.push({ type: 'update', path: entry.path, snap, changes, label: `restaurar ${Object.keys(changes).map(safe).join(', ')}` });
        }
    }

    console.log('Rollback:');
    for (const op of operations) console.log(`  ${safePath(op.path)} | ${op.label}`);
    console.log(`A restaurar: ${operations.length} | já no estado anterior: ${unchanged} | decisão manual: ${manual.length}`);
    for (const path of manual) console.log(`  DECISÃO MANUAL (modificado depois): ${safePath(path)}`);
    const copied = backup.storage?.copied ?? [];
    for (const name of copied) console.log(`  Storage: apagar cópia ${safePath(name)}`);

    if (!args.apply) return console.log('Simulação: nada foi gravado. Use --apply --backup-dir=<dir> para restaurar.');

    if (operations.length) {
        // Guarda o estado atual antes de desfazer
        saveBackup(dir, { operation: 'rollback', project: args.project, database: args.database, ...ids }, operations.map(op => ({
            ...op,
            type: op.type,
            // FieldValue.delete() não é serializável; o estado atual está em `before`
            changes: op.type === 'update' ? Object.fromEntries(Object.entries(op.changes).filter(([, v]) => !(v instanceof FieldValue))) : op.changes
        })));
        await commit(db, operations.map(toWrite(db)));
        console.log(`Gravado: ${operations.length} documento(s) restaurado(s).`);
    }
    if (copied.length) {
        const { getStorage } = await import('firebase-admin/storage');
        const bucket = getStorage(app).bucket(backup.storage.bucket);
        for (const name of copied) {
            await bucket.file(name).delete({ ignoreNotFound: true })
                .catch(error => console.log(`Storage: falha ao apagar ${safePath(name)} (${error.code ?? error.name}).`));
        }
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    args.database ||= 'default';
    const ids = { oldUid: args['old-uid'], newUid: args['new-uid'] };
    const dir = args['backup-dir'] && checkBackupDir(args['backup-dir']);
    // Meio emulador validaria as contas em um ambiente e gravaria em outro
    if (!process.env.FIRESTORE_EMULATOR_HOST !== !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
        throw new Abort('Defina FIRESTORE_EMULATOR_HOST e FIREBASE_AUTH_EMULATOR_HOST juntos, ou nenhum dos dois.');
    }

    const app = initializeApp({ projectId: args.project });
    const db = getFirestore(app, args.database);
    console.log(`Projeto: ${args.project} | banco: ${args.database} | ${ids.oldUid} -> ${ids.newUid} | ${args.apply ? 'GRAVAÇÃO' : 'SIMULAÇÃO'}`);

    if (args.rollback) return rollback({ app, db, args, ids, dir });
    const email = await validateAccounts(getAuth(app), ids);
    const context = { app, db, args, ids, email, dir };
    return args['delete-old'] ? deleteOld(context) : migrate(context);
}

main().catch(error => {
    console.error(error instanceof Abort ? error.message : `Erro inesperado (${error.code ?? error.name}): ${error.message}`);
    process.exitCode = error instanceof Abort ? error.code : 1;
});
