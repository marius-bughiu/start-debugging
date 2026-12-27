---
title: "Como habilitar a redução e a ofuscação do R8 em um build de release Android do .NET MAUI"
description: "Ative o R8 no build de Release do .NET MAUI para Android. Compare AndroidR8ObfuscationMode no .NET 10 e 11 e confira as regras e os metadados do build."
pubDate: 2026-09-13
template: how-to
tags:
  - "dotnet-maui"
  - "android"
  - "r8"
  - "dotnet-11"
  - "dotnet-10"
  - "google-play"
lang: "pt-br"
translationOf: "2026/09/how-to-enable-r8-shrinking-and-obfuscation-for-a-dotnet-maui-android-release-build"
translatedBy: "claude"
translationDate: 2026-09-13
---

**Para builds de Release do Android**, defina `AndroidLinkTool` como `r8` no `.csproj` do app MAUI. No .NET 10 com o pacote do Android [36.1.118](https://github.com/dotnet/android/releases/tag/36.1.118), defina também `AndroidR8ObfuscationMode` como `private-members` para ativar a otimização e a ofuscação seletiva. No .NET 11 com [37.2.31](https://github.com/dotnet/android/releases/tag/37.2.31), esse modo já é o padrão. Mantenha o trimming do código gerenciado ligado nos dois pacotes.

O modo por si só não ativa o R8. Um projeto pode exibir `private-members` e continuar usando o D8. Confira as duas propriedades para o destino Android e depois a saída do mesmo build.

## O que o R8 toca em um app MAUI, e o que ele não toca

Um pacote Android do MAUI carrega dois tipos de código, e eles são reduzidos por ferramentas diferentes:

- **Código gerenciado** (seu C#, o MAUI, a BCL) é aparado pelo ILLink quando `PublishTrimmed` é `true`. O R8 nunca o vê. Ofuscar C# é um problema separado que o R8 não resolve.
- O **bytecode Java e Kotlin** das bibliotecas e dos wrappers Java gerados vai para `classes*.dex`. No build padrão do MAUI, o D8 gera DEX sem redução. O R8 pode remover código sem uso, otimizar o código e renomear os membros permitidos pelas regras.

## A alteração mínima no projeto

No **.NET 10** com .NET para Android 36.1.118, o modo padrão é `disabled`. Adicione este grupo dentro do elemento `Project` existente. Se `AndroidLinkTool` já estiver definido como `r8` nesse grupo, acrescente só o modo.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
  <AndroidR8ObfuscationMode>private-members</AndroidR8ObfuscationMode>
</PropertyGroup>
```

No **.NET 11** com .NET para Android 37.2.31, basta o grupo abaixo. Se quiser usar o padrão `private-members`, remova qualquer definição de `disabled` no projeto ou no pipeline de build.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
</PropertyGroup>
```

## O que o SDK faz quando você define AndroidLinkTool

Nos dois pacotes, `Xamarin.Android.Common.targets` define `AndroidEnableProguard` quando você seleciona o R8. Deixe `EnableProguard` sem definir. `Xamarin.Android.D8.targets` também pode chamar o R8 apenas para multidex, então confira `EnableShrinking` na tarefa. Mesmo com o R8 selecionado, `AndroidDexTool` pode indicar `d8`.

Com o R8, `AndroidCreateProguardMappingFile` assume `True` por padrão. O build grava `mapping.txt` em `$(OutputPath)`. Guarde o arquivo correspondente para reconstruir as pilhas de chamadas Java. A existência do arquivo não comprova que o R8 mudou nomes.

## Como o trimming do código gerenciado protege os bindings Java

Os valores habituais no Android em Release são `PublishTrimmed=true` e `TrimMode=partial`. No 36.1.118, uma etapa do ILLink gera `proguard_project_references.cfg`. No 37.2.31, o build com CoreCLR extrai essas regras dos assemblies processados pelo linker. Elas protegem o código Java acessado pelos bindings gerenciados.

Com `PublishTrimmed=false` nesses pacotes, o R8 pode rodar mesmo sem as regras. Se o XA4304 indicar que falta o arquivo de referências, reative o trimming. Sem as regras, pode ocorrer uma `ClassNotFoundException` em tempo de execução. [O guia de MAUI da Microsoft](https://learn.microsoft.com/en-us/dotnet/maui/android/deployment/google-play-requirements?view=net-maui-10.0) recomenda as atualizações de manutenção. O pacote [36.1.135](https://github.com/dotnet/android/releases/tag/36.1.135) corrige a preservação de campos Java associados a bindings no .NET 10. No .NET 11, use [37.2.65](https://github.com/dotnet/android/releases/tag/37.2.65) ou posterior se precisar gerar essas regras sem trimming.

## Quais arquivos de configuração o R8 realmente recebe

Deixe `$(ProguardConfigFiles)` vazio. Definir essa propriedade **substitui** a lista padrão de `_CalculateProguardConfigurationFiles`. Para acrescentar regras, use `@(ProguardConfiguration)`.

- O pacote seleciona a configuração base da tabela abaixo. `proguard_xamarin.cfg` adiciona regras de runtime e de nomes, `proguard_project_references.cfg` cobre os bindings e `proguard_project_primary.cfg` protege os wrappers Java.
- Verifique as entradas `--pg-conf` para conferir as regras do app e as regras de consumo das bibliotecas. Na configuração combinada, `-dontobfuscate` desativa a renomeação e `-dontoptimize` desativa a otimização em todo o app.

## Por que os pacotes antigos preservavam os nomes Java

Em 13 de setembro de 2026, o guia tratava dos pacotes 36.1.69 (.NET 10) e 37.0.0-rc.1.2257 (.NET 11 RC 1). Ambos inseriam `-dontobfuscate` em `proguard_xamarin.cfg` e não ofereciam a seleção de modo. Use um pacote compatível. Alterar o SDK instalado ou descartar regras de keep geradas pode quebrar buscas por nome via JNI.

## Como AndroidR8ObfuscationMode afeta o R8

Os dois modos removem código Java sem uso. `disabled` desativa a ofuscação e usa uma configuração base com `-dontoptimize`. `private-members` ativa a otimização. Com `AndroidLinkTool=r8`, um modo inválido gera XA1050.

| Modo | Ofuscação | Base de otimização | Padrão |
|---|---|---|---|
| `disabled` | nenhuma, todos os nomes Java preservados | `proguard-android.txt` | .NET 10 (36.1.118) |
| `private-members` | membros private e package-private podem ser renomeados | `proguard-android-optimize.txt` | .NET 11 (37.2.31) |

No modo `private-members`, a task do R8 escreve estas regras no lugar de `-dontobfuscate`:

```proguard
-keep,allowshrinking,allowoptimization class **
-keepclassmembers,allowshrinking,allowoptimization class ** {
   public protected *;
}
-keep,allowoptimization interface ** {
   public protected *;
}
-keep,allowshrinking class * implements **
```

Para a interoperabilidade com JNI, as regras preservam os nomes de classes, interfaces e membros públicos e protegidos. Outras regras de keep podem restringir ainda mais a renomeação. Mantenha as regras geradas.

## Escrevendo regras de keep que realmente importam

Com os itens padrão do Android habilitados, os dois pacotes já incluem `proguard.cfg`. Antes de adicionar uma [regra de keep](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices), confira as regras da biblioteca. Para usar um arquivo separado só em builds de Release do Android, crie `Platforms/Android/r8-custom.cfg` e adicione este item.

```xml
<ItemGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <ProguardConfiguration Include="Platforms/Android/r8-custom.cfg" />
</ItemGroup>
```

Por exemplo, se o app usa reflexão para carregar `com.example.Probe` e chamar o construtor público sem argumentos, preserve apenas a classe e esse construtor.

```proguard
-keep class com.example.Probe {
    public <init>();
}
```

Vale a pena adicionar duas regras de diagnóstico temporariamente enquanto você faz esse ajuste, porque o seu próprio arquivo `ProguardConfiguration` é tratado como configuração da aplicação e pode usar opções globais:

```proguard
-printusage r8-usage.txt
-printconfiguration r8-merged.txt
```

Procure regras amplas demais e opções globais em `r8-merged.txt` e código removido em `r8-usage.txt`. Retire as linhas de diagnóstico ao terminar.

## Armadilhas que pegam na prática

- `AndroidR8IgnoreWarnings` vale `True` por padrão. Procure classes ausentes na saída detalhada e resolva as dependências antes de considerar a supressão de um aviso específico.
- Nem `EnableR8` nem `AndroidLinkMode=r8` selecionam o R8. `AndroidLinkMode` controla a vinculação do código gerenciado. Se vir XA4304, confira também a grafia do caminho de `ProguardConfiguration`, inclusive maiúsculas e minúsculas.
- No .NET 11, [XA4322](https://learn.microsoft.com/en-us/dotnet/android/messages/xa4322) indica que o `proguard.txt` de uma biblioteca foi ignorado por causa de uma opção global. Atualize a biblioteca ou adicione as regras de keep necessárias ao app sem a opção global.
- **O R8 custa tempo de build.** Espere que builds de Release demorem bem mais, já que o R8 faz análise de programa inteiro sobre todo o bytecode do AndroidX e do Play services. Mantenha-o só em Release.

## Verificando se o R8 realmente rodou

Consulte o projeto do app com o framework de destino real (use `net10.0-android` para .NET 10). `NETCoreSdkVersion` identifica o SDK do .NET e `AndroidNETSdkVersion` identifica o pacote do Android.

```bash
dotnet msbuild MyApp.csproj -p:TargetFramework=net11.0-android -p:Configuration=Release \
  -getProperty:NETCoreSdkVersion,AndroidNETSdkVersion,PublishTrimmed,TrimMode \
  -getProperty:AndroidLinkTool,AndroidR8ObfuscationMode
```

1. Com os exemplos acima, os quatro últimos valores devem ser `true`, `partial`, `r8` e `private-members`. Se aparecer `disabled`, confira as importações do projeto e os parâmetros da linha de comando.
2. No log binário (`-bl`) de um novo build de Release, procure a tarefa `R8` em `_CompileToDalvik`. Confira `EnableShrinking=True`, `ObfuscationMode=private-members` e `proguard-android-optimize.txt`. Se só o `D8` rodou, revise a condição e o framework de destino.
3. Em `obj/Release`, para o mesmo framework e runtime, compare `proguard/proguard_xamarin.cfg` com o bloco acima e confira se o arquivo de referências foi gerado. Verifique as opções globais nas regras combinadas. Com `disabled`, procure `-dontobfuscate` no lugar desse bloco.
4. Abra o AAB como ZIP. Em `BUNDLE-METADATA/com.android.tools/r8.json`, procure `isShrinkingEnabled`, `isOptimizationsEnabled` e `isObfuscationEnabled` em `options`. Os três valores devem ser `true`. Eles indicam quais etapas foram ativadas, sem medir a cobertura. O mapeamento padrão fica em `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map`.

[A prévia dos requisitos do Google Play](https://support.google.com/googleplay/android-developer/answer/18852573) indica que, a partir de 15 de fevereiro de 2027, cada métrica disponível (otimização, redução e ofuscação) deve atingir pelo menos 25% quando o DEX ultrapassar 10 MB em apps ou 50 MB em jogos. O [Android vitals](https://developer.android.com/google/play/vitals/code-optimization) inclui os próprios limites de DEX descompactado. Em caso de dúvida no limite, confira o bundle específico no Play Console.

O Play pode usar estatísticas válidas do `r8.json`. Se faltarem, pode estimar a ofuscação pelo mapeamento ou pelo DEX. Use `android analyze MyApp.aab` localmente se disponível. Nem um AAB menor nem uma pontuação local garantem a aprovação. Teste a inicialização, os bindings e a reflexão em Release e confira as pontuações e os avisos no explorador de app bundles.

## Leitura relacionada

- Se o Play também rejeitou o seu bundle por alinhamento de biblioteca nativa, a correção está em [Google Play rejeitando um app MAUI por causa do tamanho de página de 16 KB](/pt-br/2026/08/fix-google-play-rejects-flutter-or-maui-app-for-16-kb-page-size/).
- Trocar o runtime muda o conteúdo do APK com que o R8 trabalha; veja [migrando um app MAUI Android do Mono para o CoreCLR no .NET 11](/pt-br/2026/09/migrate-a-dotnet-maui-android-app-from-mono-to-coreclr-in-dotnet-11/).
- O outro requisito do Play com prazo neste ciclo é tratado em [mirando o Android API level 36 a partir do .NET MAUI](/pt-br/2026/09/migrate-a-dotnet-maui-android-app-to-target-android-api-level-36/).
- Quando um build de Release falha dentro da toolchain Java em vez de falhar em silêncio, comece por [Gradle build failed to produce an .apk file no MAUI Android](/pt-br/2026/05/fix-gradle-build-failed-to-produce-an-apk-file-in-maui-android/).
- A técnica do `-printusage` acima é a mesma usada para descartar o R8 como causa em [login do Firebase Auth que não persiste em um build de release Android do Flutter](/pt-br/2026/08/fix-firebase-auth-sign-in-does-not-persist-in-a-flutter-android-release-build/).

## Fontes

- [Propriedades de build do .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-properties) (`AndroidLinkTool`, `AndroidR8ObfuscationMode`, `AndroidCreateProguardMappingFile`, `AndroidProguardMappingFile`, `AndroidR8IgnoreWarnings`)
- [Build items do .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-items) (`ProguardConfiguration`, `AndroidAppBundleMetaDataFile`)
- [dotnet/android #6612: R8 sem o linker do .NET](https://github.com/dotnet/android/issues/6612) e [#12535: -dontobfuscate incondicional versus o requisito do Play](https://github.com/dotnet/android/issues/12535)
- [dotnet/android #12668: ofuscação e otimização configuráveis de membros privados](https://github.com/dotnet/android/pull/12668) e o [backport para o .NET 10 #12752](https://github.com/dotnet/android/pull/12752)
