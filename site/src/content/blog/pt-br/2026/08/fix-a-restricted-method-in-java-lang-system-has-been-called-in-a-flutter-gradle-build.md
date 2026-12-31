---
title: "Correção: A restricted method in java.lang.System has been called em um build Gradle do Flutter"
description: "Rastreie o aviso de acesso nativo do JDK 24+ em um build Flutter. Confira a classe, o caminho do JAR, a JVM e o classpath do script de build do Gradle."
pubDate: 2026-08-22
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
  - "jdk"
lang: "pt-br"
translationOf: "2026/08/fix-a-restricted-method-in-java-lang-system-has-been-called-in-a-flutter-gradle-build"
translatedBy: "claude"
translationDate: 2026-08-22
---

O aviso do [JEP 472](https://openjdk.org/jeps/472) indica que um módulo chamou `System.load` ou `System.loadLibrary` sem acesso nativo habilitado. No modo `warn`, a JVM permite a chamada. Se o build falhou, procure separadamente o erro que interrompeu a execução. Confira **a classe que fez a chamada e o caminho do JAR na segunda linha** e identifique a JVM que emitiu o aviso.

As medições originais foram feitas no Windows 11 com Flutter 3.44.2 stable (revisão `c9a6c48423`), Gradle 9.1.0, JDK 26.0.2 (`26.0.2+10-55`) e Microsoft OpenJDK 21.0.11.

## O erro em contexto

```text
WARNING: A restricted method in java.lang.System has been called
WARNING: java.lang.System::load has been called by net.rubygrapefruit.platform.internal.NativeLibraryLoader in an unnamed module (file:/C:/Users/mariu/.gradle/wrapper/dists/gradle-9.1.0-all/7wzd0jkjit61aq2p43wpjgij9/gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
WARNING: Use --enable-native-access=ALL-UNNAMED to avoid a warning for callers in this module
WARNING: Restricted methods will be blocked in a future release unless native access is enabled
```

Neste exemplo, `net.rubygrapefruit.platform.internal.NativeLibraryLoader` chamou `System::load` a partir do JAR `native-platform` da distribuição do Gradle 9.1.0. Quando a chamada usa o nome da biblioteca, aparece `System::loadLibrary`. Se aparecer `com.sun.jna.Native`, a chamada veio do JNA. Várias ferramentas podem carregar essa biblioteca.

## O que significa "a restricted method in java.lang.System has been called"?

O JEP 472, entregue no JDK 24, tornou `System::load`, `System::loadLibrary`, `Runtime::load` e `Runtime::loadLibrary` métodos restritos, e tornou restrita a operação de vincular um método `native` do JNI. Restrito significa que a JVM exige uma adesão explícita antes de o código sair do runtime, porque uma biblioteca nativa defeituosa pode corromper o heap de formas que a JVM não consegue reportar.

A JVM verifica se o módulo que fez a chamada tem acesso nativo. No modo `warn`, a falta de permissão gera o aviso.

O aviso aparece **uma vez por módulo chamador** nessa JVM. O laço abaixo tenta carregar a mesma biblioteca três vezes.

```java
// JDK 26.0.2, plain javac, no flags
public class MultiProbe {
    public static void main(String[] args) {
        for (int i = 0; i < 3; i++) {
            try { System.load("C:/Windows/System32/winhttp.dll"); }
            catch (Throwable t) { /* ignore */ }
        }
        System.out.println("DONE-MULTI");
    }
}
```

O teste imprimiu um bloco de aviso seguido de `DONE-MULTI`. Blocos repetidos no log podem vir de módulos ou JVMs diferentes, mesmo quando o caminho do JAR é o mesmo.

No JDK 26.0.2, a saída com `--illegal-native-access=warn` foi idêntica à saída padrão.

E a última linha é uma previsão, não um aviso de descontinuação sobre o seu código. "Blocked in a future release" se refere a um JDK futuro, não a um Gradle ou Flutter futuro.

## Quais versões do JDK imprimem isso, e por que o JDK 21 não?

O JDK 24 é o piso. Esse aviso não existe no JDK 21 nem no 17. Rodar a mesma sonda no Microsoft OpenJDK 21.0.11 imprime `DONE-MULTI` e mais nada.

Vale ser preciso aqui porque a restrição chegou em duas ondas. JDK 22 e 23 avisam sobre métodos restritos na Foreign Function and Memory API, então a mensagem cita `java.lang.foreign.Linker` ou algo parecido. A metade do JNI, que é a variante `java.lang.System::load` sobre a qual você está lendo, chegou no JDK 24. Se o seu aviso cita `java.lang.System`, você está no JDK 24 ou posterior.

Isso importa para o Flutter porque o Flutter não escolhe o JDK mais novo da sua máquina. Ele resolve um, nesta ordem, conforme `packages/flutter_tools/lib/src/android/java.dart`:

1. O caminho gravado por `flutter config --jdk-dir`.
2. O JBR embutido no Android Studio.
3. `JAVA_HOME`.
4. O primeiro `java` no `PATH`.

Use `flutter doctor --verbose` para conferir o executável Java e a versão que o Flutter selecionou. O daemon do Gradle ou um worker pode usar outro JDK.

## O Gradle já passa --enable-native-access para o daemon dele?

No Gradle 8.14 e 9.1.0, isso depende do JDK de destino e dos serviços nativos. O bytecode de `org.gradle.internal.jvm.JpmsConfiguration` mostrou a mesma lógica em `gradle-base-services-8.14.jar` e `gradle-base-services-9.1.0.jar`. `forDaemonProcesses(int, boolean)` e `forWorkerProcesses(int, boolean)` comparam a versão do Java alvo com `24`, e quando ela é 24 ou maior e o booleano é verdadeiro devolvem uma lista contendo `--enable-native-access=ALL-UNNAMED`. Os chamadores, `DefaultDaemonStarter` e `DefaultWorkerProcessBuilder`, passam `NativeServices.NativeServicesMode.isPotentiallyEnabled()` como esse booleano.

Durante o build, procure na saída de `jps -l` o identificador do processo registrado no log. Substitua `<pid>` por esse número para consultar localmente a versão da JVM e os argumentos de inicialização.

```bash
# JDK 26.0.2 jcmd against a running Gradle 9.1.0 daemon
jps -l
jcmd <pid> VM.version
jcmd <pid> VM.command_line
```

Em um daemon do Gradle 9.1.0 rodando sobre JDK 26.0.2 isso imprime, entre as entradas `--add-opens`, um único `--enable-native-access=ALL-UNNAMED`. Vale conhecer dois desdobramentos:

- Definir seu próprio `org.gradle.jvmargs` não sobrescreve a flag. Com `org.gradle.jvmargs=-Xmx4G -XX:MaxMetaspaceSize=2G` no `gradle.properties`, a linha de comando do daemon ainda carrega `-Xmx4G`, `-XX:MaxMetaspaceSize=2G` **e** `--enable-native-access=ALL-UNNAMED`. Isso importa especialmente no Flutter, porque o template do app já traz uma linha `org.gradle.jvmargs` não vazia por padrão.
- Definir `org.gradle.native=false` remove a flag, porque `isPotentiallyEnabled()` retorna falso. Isso não é uma correção, é o Gradle desligando a integração nativa por inteiro, e junto vai a vigilância do sistema de arquivos.

Essas observações valem para o daemon examinado. Um cliente da Tooling API, como uma IDE, roda na própria JVM e também pode usar JNI, como explicam as notas de versão do Gradle 8.14.

## Qual JVM do build está imprimindo o aviso?

**Identifique o processo.** No log detalhado, confira as mensagens de inicialização e de execução de tarefas próximas ao aviso. Use o PID ou o log de cada processo para distinguir o cliente do Gradle, o daemon e os workers iniciados em processos separados. Se as saídas se misturam, só a segunda linha não identifica a JVM.

**Confira o caminho completo do JAR.** A própria distribuição do Gradle 9.1.0 inclui `gradle-9.1.0/lib/plugins/jna-5.17.0.jar`. Um caminho em `~/.gradle/caches/modules-2/` indica onde o Gradle armazenou um artefato em cache. Nem o nome do arquivo do JNA nem o caminho do cache provam que um plugin o carregou.

**Confira o classpath do script de build.** Um app Android pode não ter a configuração `runtimeClasspath`. A configuração `debugRuntimeClasspath` mostra as dependências de execução da variante de depuração do app. Ela não identifica qual plugin de build usa o JNA. O guia [Viewing Dependencies](https://docs.gradle.org/current/userguide/viewing_debugging_dependencies.html#sec:listing-dependencies) do Gradle explica como `buildEnvironment` mostra as dependências declaradas na configuração `classpath` do bloco `buildscript` do projeto selecionado.

Execute o wrapper a partir de `android/`. No macOS ou Linux, use o comando abaixo.

```bash
./gradlew :app:buildEnvironment
```

No Windows PowerShell, use o arquivo em lote no mesmo diretório.

```powershell
.\gradlew.bat :app:buildEnvironment
```

**Se aparecer `net.java.dev.jna:jna`**, siga a árvore até a dependência que trouxe o JNA. Compare a versão selecionada com o caminho do JAR no aviso. Mesmo que coincidam, o relatório não comprova qual JVM carregou essa cópia.

**Se o JNA não aparecer**, compare o caminho com o da distribuição do Gradle. O relatório cobre apenas `:app`. Se o log apontar para outro projeto ou para um build incluído separadamente, examine as dependências do respectivo script de build. Para um worker em outra JVM, confira o comando de inicialização e o classpath dele. Se a configuração falhar antes de gerar o relatório, comece por essa falha.

## Como eu faço o aviso sumir?

**Confira primeiro a compatibilidade.** Para executar o Gradle, o Java 24 exige Gradle 8.14 ou posterior, o Java 25 exige 9.1.0 ou posterior e o Java 26 exige 9.4.0 ou posterior. O projeto do Flutter 3.44.2 usava Gradle 9.1.0, AGP 9.0.1 e Kotlin 2.3.20. Antes de alterar `android/gradle/wrapper/gradle-wrapper.properties`, confira se as demais ferramentas aceitam a versão pretendida. Esta é a URL do wrapper para o Gradle 9.4.0.

```properties
# Flutter 3.44.2 default is gradle-9.1.0-all; 9.4.0+ is required for JDK 26
distributionUrl=https\://services.gradle.org/distributions/gradle-9.4.0-all.zip
```

O build original com Gradle 9.1.0 e JDK 26.0.2 falhou com outro erro.

```text
BUG! exception in phase 'semantic analysis' in source unit '_BuildScript_' Unsupported class file major version 70
```

O Flutter reconhece esse caso. O `gradle_errors.dart` casa com `Unsupported class file major version\s+\d+` e imprime uma caixa dizendo que sua versão do Gradle é incompatível com a versão do Java que o Flutter está usando, com um ponteiro para `flutter doctor --verbose`.

**Confira a ferramenta que inicia essa JVM.** Procure uma atualização compatível ou consulte a documentação de quem mantém a ferramenta. Se o Flutter escolheu um JDK inesperado, reveja a ordem de seleção acima. Os argumentos do daemon não configuram a JVM de um cliente separado.

Mantenha o acesso nativo restrito. `--enable-native-access=ALL-UNNAMED` concede acesso nativo a todo o código no classpath dessa JVM. Não copie essa opção para `org.gradle.jvmargs`, `kotlin.daemon.jvmargs` ou `GRADLE_OPTS` para silenciar um aviso.

## É seguro colocar --illegal-native-access=allow no gradle.properties?

Não. A opção também pode impedir que a JVM de um colega seja iniciada.

`--illegal-native-access` foi introduzida junto com o JEP 472 no JDK 24. No JDK 21 ela não existe, e uma opção `-` desconhecida é fatal na inicialização da JVM:

```text
Unrecognized option: --illegal-native-access=deny
Error: Could not create the Java Virtual Machine.
Error: A fatal exception has occurred. Program will exit.
```

Deixe `--illegal-native-access` fora das configurações compartilhadas. O modo `allow` reduz as restrições e o JEP 472 o descreve como temporário.

## O que acontece quando o aviso vira erro?

No teste com JDK 26.0.2 e `--illegal-native-access=deny`, o carregamento da biblioteca nativa do Gradle gerou esta exceção.

```text
Exception in thread "main" net.rubygrapefruit.platform.NativeException: Failed to load native library 'native-platform.dll' for Windows 11 amd64.
	at net.rubygrapefruit.platform.internal.NativeLibraryLoader.load(NativeLibraryLoader.java:67)
	at net.rubygrapefruit.platform.Native.init(Native.java:60)
Caused by: java.lang.IllegalCallerException: Illegal native access from an unnamed module (file:/C:/.../gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
	at java.base/java.lang.Module.ensureNativeAccess(Module.java:311)
	at java.base/java.lang.System$1.ensureNativeAccess(System.java:2110)
```

A biblioteca relatou uma falha ao carregar a DLL. Procure `IllegalCallerException` na sequência de exceções indicada por `Caused by` para entender por que o JDK recusou a chamada.

## Relacionados

- [Toolchain installation does not provide the required capabilities: \[JAVA_COMPILER\]](/pt-br/2026/08/fix-toolchain-installation-does-not-provide-the-required-capabilities-in-flutter/) cobre a outra metade da história do JDK no Flutter, em que o Gradle resolve um JRE em vez de um JDK.
- [Gradle task assembleDebug failed with exit code 1](/pt-br/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/) mostra como extrair o erro real de um log de build Android do Flutter.
- [flutter doctor informa que o componente cmdline-tools está faltando](/pt-br/2026/08/fix-flutter-doctor-cmdline-tools-component-is-missing/) é o complemento para quando o próprio `flutter doctor --verbose` está insatisfeito.
- [A UI do Flutter sobrepõe a barra de navegação do Android após mirar o SDK 35](/pt-br/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/) é outro caso em que uma mudança da plataforma Android aparece tarde em um projeto Flutter.

## Fontes

- [JEP 472: Prepare to Restrict the Use of JNI](https://openjdk.org/jeps/472), que define os métodos restritos e a adesão `--enable-native-access`.
- [JDK 24: Prepares Restricted Native Access](https://inside.java/2024/12/09/quality-heads-up/) no Inside Java, a nota de divulgação de qualidade para a mudança do JDK 24.
- [Matriz de compatibilidade de Java do Gradle](https://docs.gradle.org/current/userguide/compatibility.html), para a versão do Gradle exigida por cada release do Java.
- [Notas da versão Gradle 8.14](https://docs.gradle.org/8.14/release-notes.html), que adicionam suporte do daemon ao Java 24 e sinalizam o requisito de JNI da própria Tooling API.
- Fontes do Flutter 3.44.2: `packages/flutter_tools/lib/src/android/java.dart` para a ordem de resolução do JDK e `packages/flutter_tools/lib/src/android/gradle_errors.dart` para o handler da versão de class file.
