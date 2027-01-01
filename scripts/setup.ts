import { execSync } from 'child_process';

function run(cmd: string, env: any = {}) {
    console.log(`\n▶ Executando: ${cmd}`);
    execSync(cmd, { 
        stdio: 'inherit',
        env: { ...process.env, ...env }
    });
}

function checkJava() {
    console.log('🔍 Validando JDK 21+...');
    try {
        // Tenta capturar a saída do java -version.
        // O comando joga informações no stderr, capturamos ambos.
        const output = execSync('java -version 2>&1').toString();
        
        // Verifica se há indicações de versão superior ou igual a 21
        const versionMatch = output.match(/version "(\d+)/) || output.match(/openjdk version "(\d+)/);
        
        if (versionMatch) {
            const majorVersion = parseInt(versionMatch[1], 10);
            if (majorVersion >= 21) {
                console.log(`✅ JDK compatível encontrado: versão ${versionMatch[1]}`);
                return;
            }
        }
        
        throw new Error(`Java 21 ou superior é obrigatório. Versão encontrada no Path padrão: ${output.trim()}`);
    } catch (err: any) {
        if (process.env.JAVA_HOME) {
            try {
                const out = execSync(`"${process.env.JAVA_HOME}/bin/java" -version 2>&1`).toString();
                const m = out.match(/version "(\d+)/);
                if (m && parseInt(m[1], 10) >= 21) { console.log('JDK 21+ via JAVA_HOME'); return; }
            } catch {}
        }

        console.error('❌ Falha: Java JDK 21+ não está instalado ou não pôde ser localizado.');
        console.error('Requisito: Instale-o via "winget install Microsoft.OpenJDK.21" ou ajuste o PATH.');
        process.exit(1);
    }
}

async function main() {
    console.log('🚀 Iniciando onboarding automatizado do projeto (Setup)...');

    // 1. Validar pré-requisito Java
    checkJava();

    // 2. Instalar dependências locais
    run('npm install');

    // 3. Executar testes unitários
    console.log('\n🧪 Executando testes unitários...');
    run('npm run test:unit');

    console.log('\n✅ Setup completo! O ambiente de desenvolvimento está pronto.');
    console.log('Para subir o servidor de desenvolvimento: npm run dev');
}

main().catch((err) => {
    console.error('❌ Ocorreu um erro durante o setup:', err);
    process.exit(1);
});
