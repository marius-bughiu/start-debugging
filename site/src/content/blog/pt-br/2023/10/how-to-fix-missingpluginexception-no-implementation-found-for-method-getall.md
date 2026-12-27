---
title: "Como corrigir: MissingPluginException: No implementation found for method getAll"
description: "Diferencie uma falha no binding do Flutter, uma chamada a getAll sem handler e um armazenamento vazio no shared_preferences sem sobrescrever dados."
pubDate: 2023-10-30
updatedDate: 2023-11-01
tags:
  - "flutter"
lang: "pt-br"
translationOf: "2023/10/how-to-fix-missingpluginexception-no-implementation-found-for-method-getall"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Se você acabou de adicionar `shared_preferences` com o app em execução, pare o app por completo e compile de novo para o mesmo destino.** Se o erro só ocorre em um teste ou em uma tarefa em segundo plano, confira primeiro onde esse código é executado.

`MissingPluginException(No implementation found for method getAll on channel plugins.flutter.io/shared_preferences)`

Na primeira leitura, a API legada `SharedPreferences.getInstance()` pode chamar [`getAll` por um canal de métodos](https://pub.dev/documentation/shared_preferences_platform_interface/2.4.2/method_channel_shared_preferences/MethodChannelSharedPreferencesStore/getAll.html). Essa [exceção](https://api.flutter.dev/flutter/services/MissingPluginException-class.html) indica que nenhum plugin tratou a chamada nessa instância do motor Flutter. Outras implementações podem usar canais diferentes.

**Se a leitura falhar, não salve os valores padrão.** Preserve o app e os dados. Registre o erro e a pilha de chamadas, corrija a falha e tente ler de novo. Confira uma chave conhecida antes de retomar as gravações.

## Confira a primeira leitura na inicialização

Se você precisa das preferências antes de `runApp`, [inicialize o binding](https://api.flutter.dev/flutter/widgets/WidgetsFlutterBinding/ensureInitialized.html) antes da primeira chamada ao plugin. Caso contrário, `runApp` já faz isso. Este `main.dart` de diagnóstico exibe apenas o número de chaves visíveis. Se a leitura falhar, o erro se propaga antes de `runApp`.

```dart
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  final count = prefs.getKeys().length;
  runApp(Text('$count', textDirection: TextDirection.ltr));
}
```

- **`FlutterError` com `Binding has not yet been initialized`** apareceu em um teste no modo debug ao omitir a linha que inicializa o binding. Procure uma leitura anterior, por exemplo no construtor de um serviço.
- **`MissingPluginException` após a inicialização** indica que ainda não há quem trate a chamada. O binding permite que o Dart envie mensagens. Ele não adiciona código nativo ao app em execução.
- **`0` na tela** indica que a leitura foi bem-sucedida e não encontrou chaves visíveis. Se você esperava dados, confira o ID do app, o flavor, o prefixo das chaves e o local de armazenamento antes de gravar. Ao trocar para `SharedPreferencesAsync` no Android, você pode passar a ler do DataStore.

## Verifique a compilação nativa

Em um app Flutter padrão, declare `shared_preferences` no `pubspec.yaml`. O Flutter inclui automaticamente as implementações para Android e iOS. Depois de adicionar ou alterar código nativo do plugin, pare o app, execute `flutter pub get` e compile e execute o mesmo flavor de novo. [Hot reload e hot restart](https://docs.flutter.dev/packages-and-plugins/using-packages) só atualizam o código Dart. Procure o primeiro erro do plugin nos logs de compilação e inicialização.

Se o Gradle apontar um conflito de `minSdk`, confira a versão resolvida no `pubspec.lock`. [A versão 2.5.5 do plugin para Android](https://github.com/flutter/packages/blob/shared_preferences_android-v2.5.5/packages/shared_preferences/shared_preferences_android/android/build.gradle.kts) declara `minSdk = 24`. Esse é um requisito de compilação. Alterar `minSdk` não registra um handler em um app que já está rodando.

Se a falha só ocorre em release, compare o ponto de entrada, o flavor e os logs de registro do plugin com os de debug. Mantenha a configuração do R8. Só considere [uma regra de preservação específica](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices) se identificar o código que o otimizador removeu ou renomeou.

## Identifique qual motor fez a chamada

Se as preferências carregam na tela principal, mas a leitura falha em outra instância de `FlutterEngine`, procure `SharedPreferencesPlugin` no código gerado para registrar os plugins. Confira se o registro foi concluído na instância em que a leitura falhou. Chamar `registerWith()` no Dart não instala o handler nativo que falta.

- No Android, se a [`FlutterActivity`](https://api.flutter.dev/javadoc/io/flutter/embedding/android/FlutterActivity.html#configureFlutterEngine(io.flutter.embedding.engine.FlutterEngine)) cria o motor e você sobrescreve `configureFlutterEngine`, mantenha a chamada a `super.configureFlutterEngine(flutterEngine)`. Para um motor fornecido externamente, confira o código que o cria.
- Ao [integrar o Flutter a um app iOS](https://docs.flutter.dev/add-to-app/ios/add-flutter-screen), confira se `GeneratedPluginRegistrant` é executado para o motor da tela em questão. Evite registrar os plugins duas vezes.

## Verifique a execução em segundo plano

Para tarefas sem interface, como as do `background_fetch`, siga as instruções do agendador para configurar o callback e confira o motor que ele inicia. Se [você criar um isolate](https://docs.flutter.dev/perf/isolates#using-platform-plugins-in-isolates), passe o `RootIsolateToken` do isolate raiz para ele e chame `BackgroundIsolateBinaryMessenger.ensureInitialized(token)` nesse novo isolate antes de usar canais de plataforma.

## Teste a leitura vazia e a falha separadamente

Os [testes unitários e de widgets](https://docs.flutter.dev/testing/plugins-in-tests) rodam sem os plugins nativos do app. Para simular um armazenamento vazio, chame [`SharedPreferences.setMockInitialValues({})`](https://pub.dev/documentation/shared_preferences/2.5.6/shared_preferences/SharedPreferences/setMockInitialValues.html) antes da primeira leitura do teste. Em outro teste, faça a leitura lançar uma exceção e confirme que o app não grava nada. Verifique o registro nativo em um teste de integração.

**Verificado no macOS arm64** com `dart analyze` e `flutter test --no-pub`. Os testes locais reproduziram os três resultados. Após a falha, uma nova leitura com um handler simulado retornou uma chave existente. Não foram gerados builds para Android ou iOS.

Flutter 3.44.8, Dart 3.12.2, [`shared_preferences` 2.5.6](https://pub.dev/packages/shared_preferences/versions/2.5.6), [`shared_preferences_android` 2.5.5](https://pub.dev/packages/shared_preferences_android/versions/2.5.5), [`shared_preferences_foundation` 2.5.7](https://pub.dev/packages/shared_preferences_foundation/versions/2.5.7), [`shared_preferences_platform_interface` 2.4.2](https://github.com/flutter/packages/blob/shared_preferences_platform_interface-v2.4.2/packages/shared_preferences/shared_preferences_platform_interface/lib/method_channel_shared_preferences.dart), `jni` 1.1.2.
