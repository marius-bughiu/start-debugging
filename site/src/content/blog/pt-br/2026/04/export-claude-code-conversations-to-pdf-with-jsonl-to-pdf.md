---
title: "Exporte conversas do Claude Code para PDF com jsonl-to-pdf"
description: "Converta um JSONL do Claude Code em PDF local com jsonl-to-pdf. Teste com duas mensagens fictícias e veja o que pode continuar visível após o mascaramento."
pubDate: 2026-04-29
tags:
  - "claude-code"
  - "ai-agents"
  - "cli"
  - "pdf"
lang: "pt-br"
translationOf: "2026/04/export-claude-code-conversations-to-pdf-with-jsonl-to-pdf"
translatedBy: "claude"
translationDate: 2026-04-29
---

`jsonl-to-pdf convert` transforma uma conversa local do Claude Code em PDF. Uma sessão real pode conter saídas de terminal, capturas de tela e dados de outras pessoas. Mantenha as exportações completas em ambiente privado e restrinja o acesso interno a quem tem permissão para ler o original. **Use sessões fictícias em exemplos públicos.**

## Crie seu primeiro PDF com duas mensagens

Em uma pasta nova e vazia, salve estas duas linhas como `demo.jsonl`. Mantenha cada objeto JSON em uma única linha. Você não precisa de um histórico do Claude Code.

```text
{"type":"user","sessionId":"demo","message":{"role":"user","content":"What changed?"}}
{"type":"assistant","sessionId":"demo","message":{"role":"assistant","content":"Only the heading."}}
```

Execute o comando nessa pasta. Se você tem Node.js 18 ou superior e npm, mas ainda não instalou a CLI, substitua `jsonl-to-pdf` por `npx jsonl-to-pdf@1.0.3` nos exemplos de conversão. A primeira execução pode baixar o pacote do npm ([metadados da versão 1.0.3](https://registry.npmjs.org/jsonl-to-pdf/1.0.3)). **Escolha um novo nome de saída a cada execução.** A versão 1.0.3 do npm pode sobrescrever arquivos existentes.

```bash
jsonl-to-pdf convert demo.jsonl -o local.pdf
```

Abra `local.pdf`. Você deve ver “What changed?” e “Only the heading.” em uma só página. Para converter um arquivo existente localmente, substitua `demo.jsonl` pelo caminho dele e escolha outro nome de saída.

## Onde o Claude Code guarda suas conversas

Por padrão, o Claude Code salva as sessões em `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`. No nome da pasta do projeto, os separadores de caminho são substituídos por `-`. Por exemplo, `/work/demo` vira `-work-demo`. Cada linha contém um objeto JSON que pode incluir metadados da sessão.

As sessões de subagentes podem ficar ao lado do arquivo principal, em `<session-id>/subagents/`. Executar `jsonl-to-pdf` sem argumentos abre um seletor local. Um nome de arquivo gerado a partir do título da sessão pode revelar a tarefa. Use `convert` com `-o` para escolher um nome neutro.

Procure uma sessão com `list` ou use `list --json` para processar a lista em um script. As duas saídas podem mostrar caminhos locais. Evite que apareçam em logs públicos.

```bash
jsonl-to-pdf list
jsonl-to-pdf list --json
```

## O que vai parar no PDF

Além das mensagens, uma exportação completa pode incluir blocos de raciocínio, argumentos e resultados de ferramentas, imagens e sessões de subagentes. Consulte o JSONL original se algo estiver faltando ou se houver caracteres ilegíveis. Adicione `--dark` para usar um fundo escuro.

```bash
jsonl-to-pdf convert demo.jsonl -o dark.pdf --dark
```

## Subagentes em linha ou como apêndice

Por padrão, as conversas dos subagentes aparecem junto às chamadas de ferramentas que as iniciaram. Use `appendix` para ler primeiro a conversa principal. As duas opções podem incluir o mesmo conteúdo privado. No exemplo de duas mensagens, não há sessões de subagentes para mover.

```bash
jsonl-to-pdf convert demo.jsonl -o inline.pdf --subagents-mode inline
jsonl-to-pdf convert demo.jsonl -o appendix.pdf --subagents-mode appendix
```

A versão 1.0.3 do npm pode ignorar `--no-subagents` e `--no-thinking`. Mesmo quando uma versão omite a sessão de um subagente, a conversa principal pode citar a saída dele.

O exemplo a seguir vale **apenas para a CLI compilada a partir de ac3d4df**. Ele omite sessões de subagentes e blocos de raciocínio. As chamadas e os resultados de ferramentas da conversa principal ainda podem aparecer.

```bash
jsonl-to-pdf convert demo.jsonl -o parent.pdf --no-subagents --no-thinking
```

## O que ainda fica visível após compactar e mascarar

`--compact` oculta os blocos de raciocínio e encurta entradas e saídas longas de ferramentas. As linhas visíveis ainda podem conter dados privados.

`--redact` mascara os padrões que reconhece. Dados pessoais e caminhos no texto podem passar despercebidos. Confira também imagens, saídas de ferramentas, sessões de subagentes, títulos, propriedades do PDF e nomes de arquivos. **Nenhuma dessas cópias locais está automaticamente pronta para envio.**

```bash
jsonl-to-pdf convert demo.jsonl -o compact.pdf --compact --redact
jsonl-to-pdf convert demo.jsonl -o masked.pdf --redact
```

## Confira se é possível gerar um trecho só com texto

A [CLI compilada a partir de ac3d4df](https://github.com/marius-bughiu/jsonl-to-pdf/blob/ac3d4df37fae73edc1001e8fddcbe167a2b75ef9/README.md#review-a-text-only-excerpt-before-sharing) aceita `review`. A versão 1.0.3 do npm não tem esse comando. As duas informam `1.0.3`, então confira exatamente a CLI que você pretende usar.

```bash
jsonl-to-pdf --help
jsonl-to-pdf review --help
```

1. Na primeira saída, procure `review` em **COMMANDS**.
2. Na segunda, **USAGE** deve mostrar `jsonl-to-pdf review`, e `--output` deve estar marcado como **(required)**.

**Se alguma verificação falhar, pare.** Na versão 1.0.3 do npm, o segundo comando termina com sucesso, mas exibe a ajuda de `convert`. Não use uma exportação completa como alternativa nem tente `convert --review`. Versões antigas podem ignorar opções desconhecidas sem avisar.

Se as duas verificações passarem, indique um novo caminho de saída para `review`.

```bash
jsonl-to-pdf review demo.jsonl --output excerpt.pdf
```

O trecho mantém apenas o texto do usuário e do assistente na conversa principal e mascara os padrões reconhecidos. Ficam de fora as chamadas e os resultados de ferramentas, os blocos de raciocínio, as imagens, as sessões de subagentes e os metadados de origem. Uma mensagem ainda pode citar um log privado. **Antes de qualquer compartilhamento autorizado, leia todas as páginas e confira o nome do arquivo e as propriedades do PDF.** Consulte o original se faltarem caracteres ou se aparecer `◊` no lugar deles.

## Impressão e arquivamento privado

Para imprimir, abra o PDF salvo em um leitor local. Na versão 1.0.3 do npm, `-o -` grava o PDF em disco e exibe o caminho. Se você redirecionar essa saída para uma impressora, ela receberá apenas o caminho.

**Arquivo interno opcional na CI.** Em uma [tarefa agendada do Claude Code](/pt-br/2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues/), deixe os envios automáticos desativados por padrão. Antes de enviar uma transcrição real, confirme a autorização, quem pode baixar o artefato ou ler os logs e por quanto tempo cada um fica armazenado. Em caso de dúvida, mantenha o arquivo local.

O [guia de CLAUDE.md](/pt-br/2026/04/how-to-write-a-claude-md-that-actually-changes-model-behaviour/) explica como documentar as regras do projeto. Aplique as permissões e os prazos de retenção no próprio sistema de arquivamento.
