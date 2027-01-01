// Trava de projeto: garante que CLI, .firebaserc e .firebase-environment
// apontam todos para o MESMO projeto — o da sua instalacao, nao um fixo.
// Defina o projeto esperado em FIREBASE_PROJECT_ID ou em
// .firebase-environment (arquivo local, fora do git num fork).
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(projectRoot, ".firebase-environment");
const expected = (process.env.FIREBASE_PROJECT_ID
  || (fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8").trim() : "")).trim();

if (!expected) {
  console.error("[FIREBASE GUARD] Defina FIREBASE_PROJECT_ID ou crie .firebase-environment com o ID do seu projeto.");
  process.exit(1);
}
const rcFile = path.join(projectRoot, ".firebaserc");
if (fs.existsSync(rcFile)) {
  const rc = JSON.parse(fs.readFileSync(rcFile, "utf8"));
  const aliases = Object.values(rc.projects || {});
  if (aliases.some((p) => p !== expected)) {
    console.error(`[FIREBASE GUARD] .firebaserc aponta para outro projeto que nao '${expected}'.`);
    process.exit(1);
  }
}
try {
  const output = execSync("npx firebase-tools use", { encoding: "utf8" }).trim();
  if (!output.includes(expected)) {
    console.error(`[FIREBASE GUARD] Projeto ativo no CLI nao e '${expected}': ${output}`);
    process.exit(1);
  }
} catch (e) {
  if (e.status) { console.error("[FIREBASE GUARD] firebase use falhou; rode `npx firebase-tools use <seu-projeto>`."); process.exit(1); }
  throw e;
}
console.log(`✅ OK: projeto Firebase consistente em ${expected}.`);
