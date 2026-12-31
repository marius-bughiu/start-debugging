---
title: "Correção: MSB3027 Could not copy X to Y. Exceeded retry count of 10. Failed"
description: "MSB3027 indica que o MSBuild esgotou as tentativas de cópia. Confira os caminhos e o erro do sistema para identificar arquivos em uso ou falhas de gravação."
pubDate: 2026-05-11
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "csproj"
lang: "pt-br"
translationOf: "2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count"
translatedBy: "claude"
translationDate: 2026-05-11
---

O MSBuild emite MSB3027 quando esgota as tentativas de copiar um arquivo. Procure na saída da compilação **a origem, o destino e a mensagem do sistema operacional** referentes àquela cópia. Se a mensagem disser que `out` já existe, veja se há um arquivo no lugar desse diretório. Nesse caso, corrigir o caminho de saída pode resolver o problema.

## Qual mensagem explica a falha?

Confira se o projeto e os dois caminhos coincidem. Em compilações paralelas, as mensagens de cópias diferentes podem se intercalar.

- [MSB3026](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3026) é um aviso que indica a próxima tentativa e o tempo de espera. A cópia ainda pode dar certo ou falhar.
- [MSB3027](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3027) indica que a última tentativa falhou. `Exceeded retry count of 10` significa que houve uma tentativa inicial e mais dez para aquele arquivo.
- [MSB3021](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3021) informa que a cópia falhou e geralmente inclui o erro do sistema. Pode aparecer sozinho, mesmo em um SDK atual.

## O que verificar antes de compilar de novo?

- **Arquivo em uso no Windows.** Se a mensagem identificar um processo, confira o PID e o caminho completo no momento da falha. No [Process Explorer](https://learn.microsoft.com/en-us/sysinternals/downloads/process-explorer), pesquise o nome do arquivo entre os identificadores abertos e as DLLs carregadas. Encontrar o arquivo nessa lista não basta para concluir que o processo impediu a gravação. Se for sua própria sessão de depuração, aguarde o término normal da sessão. Deixe intactos os processos e identificadores que você não reconhece.
- **O caminho já existe ou não foi encontrado.** Confirme se a origem existe e se os componentes já existentes no caminho antes do nome do arquivo de destino são diretórios. Se um arquivo ocupar um desses nomes, corrija o caminho de saída. Se duas compilações gravarem no mesmo caminho completo, use diretórios de saída distintos ou ordene as etapas para que só uma grave por vez.
- **Acesso negado.** Verifique as permissões da conta que executa a compilação na origem e no destino e confira os atributos de somente leitura. Escolha um diretório de saída aprovado em que a conta possa gravar. Se suspeitar de uma ferramenta de segurança, compare os eventos registrados por ela com o caminho e o horário da falha. Mantenha a proteção ativa e, se necessário, consulte o administrador.
- **Disco cheio ou compartilhamento indisponível.** Verifique o espaço livre e a cota no volume de destino ou confirme se a conta da compilação consegue acessar o compartilhamento. Restabeleça o acesso ou escolha um destino com espaço suficiente.

Compile o projeto afetado novamente e confira o arquivo no caminho esperado. Se a compilação funcionar, mas o aplicativo publicado não encontrar um assembly, [confira a pasta de publicação e a lista de dependências](/pt-br/2026/05/fix-could-not-load-file-or-assembly-in-published-app/).

## Quantas tentativas o MSBuild faz?

Quando a falha permite uma nova tentativa, o [laço da tarefa `Copy`](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L991-L1115) permite até `1 + Retries` tentativas por arquivo. `RetryDelayMilliseconds` define a pausa antes de cada nova tentativa. Dez pausas de 1.000 ms somam cerca de dez segundos de espera, além do tempo de E/S. A compilação pode levar mais tempo. Em alguns erros, a tarefa falha já na primeira tentativa.

A [documentação da tarefa](https://learn.microsoft.com/en-us/visualstudio/msbuild/copy-task) indica zero como valor padrão de `Retries`. O [código do MSBuild](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L114-L130) inicializa essa opção com 10 e a pausa com 1.000 ms. No macOS arm64 com os SDKs do .NET 10.0.301, 10.0.302, 10.0.403 e 11.0.100, tanto uma tarefa `Copy` sem esses parâmetros quanto um projeto do SDK com `CopyToOutputDirectory="Always"` anunciaram dez novas tentativas com pausas de 1.000 ms.

Confira o elemento `Target` que chama `Copy`. [O que o SDK usa para copiar os arquivos de saída](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Microsoft.Common.CurrentVersion.targets#L5516-L5533) passa `CopyRetryCount` e `CopyRetryDelayMilliseconds` para a tarefa. As duas propriedades foram avaliadas como cadeias de caracteres vazias no projeto de teste. Um `Target` personalizado pode ignorá-las. Defina um limite baixo e explícito apenas se a falha for comprovadamente temporária. Aumentar o limite no repositório inteiro pode mascarar gravações concorrentes.

## Como reproduzir o erro sem bloquear um arquivo

Em um novo diretório temporário, crie dois arquivos de texto comuns chamados `input.txt` e `out` (o segundo sem extensão). Salve o conteúdo a seguir em `Copy.proj` no mesmo diretório.

```xml
<Project>
  <Target Name="Probe">
    <Copy SourceFiles="input.txt" DestinationFiles="out/result.txt"
          Retries="$(CopyRetryCount)"
          RetryDelayMilliseconds="$(CopyRetryDelayMilliseconds)" />
  </Target>
</Project>
```

Execute este comando no diretório de teste. Para esta cópia, são permitidas até três tentativas e as pausas programadas somam no máximo 200 ms.

```text
dotnet msbuild Copy.proj -nologo -p:CopyRetryCount=2 -p:CopyRetryDelayMilliseconds=100
```

Nos SDKs testados, MSB3026 anunciou as novas tentativas 1 e 2 com uma pausa de 100 ms antes de cada uma. Em seguida vieram MSB3027 e MSB3021. A pista estava na última mensagem, `The file '…/out' already exists`. Com `CopyRetryCount=0`, houve uma única tentativa e só apareceu MSB3021.

Mantenha `DestinationFiles="out/result.txt"` neste exemplo. Ao usar `DestinationFolder="out"` no lugar desse atributo, a tarefa `Copy` detectou um arquivo no caminho do diretório de destino e emitiu MSB3021 de imediato, mesmo com duas novas tentativas configuradas.

Renomeie apenas o arquivo de teste `out` para `note.txt` e repita o comando original. Agora a cópia funciona e `out/result.txt` tem o mesmo conteúdo de `input.txt`.
