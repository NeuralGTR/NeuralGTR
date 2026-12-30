<h1 align="center">NeuralGTR</h1>

<p align="center">
  <b>Una app de IA de código abierto que chatea, programa, busca en la web y usa tu equipo por ti.</b><br>
  Empieza una tarea de programación en tu escritorio y luego síguela y apruébala desde tu teléfono.
</p>

<p align="center">
  <a href="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Licencia: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-Hans.md">简体中文</a></p>

<p align="center">
  <a href="https://neuralgtr.com/download">Descargar</a> ·
  <a href="#funciones">Funciones</a> ·
  <a href="#inicio-rápido">Inicio rápido</a> ·
  <a href="docs/README.md">Documentación</a> ·
  <a href="CONTRIBUTING.md">Contribuir</a>
</p>

<p align="center">
  <img alt="NeuralGTR Desktop en uso: un gráfico de un modelo en este equipo, el selector de modelos, una respuesta de búsqueda web con fuentes, Code arreglando dos pruebas que fallan, y Ajustes → Modelos" src="docs/images/demo.gif" width="100%">
</p>

**NeuralGTR** funciona con cualquier modelo: uno que se ejecuta en tu propio equipo, tu propia clave de un proveedor o cualquier
servidor compatible con OpenAI, o un modelo alojado. Es gratis, privado por defecto y no necesita cuenta.
→ [Dirección del producto](docs/product/direction.md)

## Funciones

| | |
| --- | --- |
| **Cualquier modelo** | Modelos locales con llama.cpp, y MLX en los Mac (cualquier GGUF de Hugging Face, del tamaño que cabe en tu equipo, o los que ya tienen Ollama y LM Studio; se cargan cuando los usas y se abren a tu editor mediante una API local; leen imágenes, hablan y transcriben; tus propias versiones con instrucciones y adaptadores; `ngtr launch` inicia Claude Code, Codex y otras herramientas de programación con ellos; en un servidor sin la app con `ngtr models serve` o una imagen de Docker), tus propias claves (OpenAI, Anthropic, Gemini, OpenRouter y 40 más) o cualquier servidor compatible con OpenAI. → [Modelos locales](docs/product/local-models.md) · [Proveedores](docs/product/providers.md) |
| **Chat** | Búsqueda web con citas, archivos y carpetas adjuntos, proyectos con sus propios archivos, instrucciones y memoria (vinculados a carpetas de Code), bases de conocimiento con tus propios documentos, ajustes predefinidos de modelos, memoria entre chats, gráficos y tablas en las respuestas, modo de voz, habilidades. → [App web](docs/product/web.md) · [Búsqueda](docs/product/search.md) · [Memoria](docs/product/memory.md) |
| **NeuralGTR Code** | Un agente de programación en una carpeta de tu equipo: un mapa del proyecto y sus propios comandos de prueba y compilación desde el principio, comandos en un sandbox, diffs y git (blame, conflictos, `gh` para pull requests y CI; siempre pregunta antes de reescribir el historial), modo de plan, subagentes, MCP, plugins de npm o Git, un terminal real, menciones de archivos con `@`; también `ngtr` en un terminal, dentro de Zed o JetBrains, servido a tu navegador (`ngtr serve`) y en proyectos por SSH o en WSL. → [Code](docs/product/code.md) |
| **Conectores** | Notion, Linear, GitHub, Sentry y 40 apps más con un clic, o cualquier servidor MCP; y NeuralGTR como servidor MCP para Claude y otras apps de IA (`ngtr mcp serve`). → [Conectores](docs/product/connectors.md) |
| **App de escritorio** | macOS, Windows y Linux, con modelos locales, acceso al equipo y control de pantalla (una app en segundo plano o toda la pantalla); también un navegador integrado que compartes con el agente, sesiones en pestañas y ventanas, vista previa de archivos, temas y atajos a tu gusto. Una app nativa, escrita en Rust. → [Descargar](https://neuralgtr.com/download) · [Escritorio](docs/product/desktop-core.md) |
| **En todas partes** | App web instalable, una extensión de Chrome, VS Code y tu teléfono emparejado con el escritorio: sigue Code o chatea con los modelos locales de tu equipo (Local Anywhere), e invita a amigos o a un equipo a usarlos con un límite diario. → [Extensión](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [Teléfono](docs/product/phone.md) · [Local Anywhere](docs/product/local-anywhere.md) |
| **Cuentas (opcionales)** | Llaves de acceso, inicio de sesión con Google, sincronización cifrada entre dispositivos, chats compartidos y enlaces a sesiones de Code, modelos compartidos con otras cuentas (tu servidor o tu clave, con un límite diario por persona), chats programados, restablecimiento de contraseña y alertas de seguridad por correo. → [Cuentas](docs/product/accounts.md) · [Sincronización](docs/product/sync.md) · [Correo](docs/product/mail.md) |
| **Alojamiento** | Todo el sistema en Modal, con una GPU que escala a cero; una consola de administración en su propio host con estadísticas de uso propias. → [Alojamiento](docs/operations/hosting.md) · [Administración](docs/product/admin.md) · [Estadísticas de uso](docs/product/analytics.md) |

## Inicio rápido

**[Descarga la app de escritorio](https://neuralgtr.com/download)** para macOS, Windows o Linux ([¿vienes de la app anterior?](https://docs.neuralgtr.com/moving)), o usa NeuralGTR en el navegador en
[neuralgtr.com/app](https://neuralgtr.com/app).

Para ejecutarlo desde el código fuente necesitas Node.js. Luego añade un modelo en **Ajustes → Modelos**: tu propia clave de API o un servidor
local como Ollama o LM Studio ([Usa tu propio modelo](docs/product/providers.md)). La app de escritorio ejecuta modelos locales y busca en la web
sin configurar nada.

```bash
cd web && npm install && npm run dev   # the app at http://localhost:3000/app
```

`ngtr`, NeuralGTR Code y chats en un terminal (`ngtr login` para tu cuenta, `ngtr models add` para tus propios modelos), se instala desde npm o
Homebrew ([ngtr](docs/product/code.md#ngtr)):

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

<details>
<summary><b>App de escritorio, extensiones y más comandos</b></summary>

```bash
(cd web && npm install) && (cd desktop && npm install && npm run web && npm run build)   # NeuralGTR Desktop, que también necesita Rust: primero lo que se ejecuta detrás de su ventana
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"   # luego la app
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

Todos los comandos, con lo que hace cada uno: [AGENTS.md](AGENTS.md#commands). Servicios opcionales (búsqueda web, búsqueda en documentos,
voz): [App web](docs/product/web.md).
</details>

## Documentación

| | |
| --- | --- |
| **[La app](docs/README.md#the-app)** | app web, escritorio, proveedores, búsqueda, memoria, cuentas, sincronización, extensiones |
| **[Operaciones](docs/README.md#operations)** | alojamiento, servicios, seguridad |
| **[Proyecto](docs/README.md#project)** | decisiones, hoja de ruta |

## Contribuir

Consulta [CONTRIBUTING.md](CONTRIBUTING.md). Lo más bienvenido son las correcciones de errores y las issues con la etiqueta [`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)
(empieza por [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22));
habla antes de otros trabajos más grandes. Quienes contribuyen firman el [Acuerdo de licencia para contribuyentes](CLA.md) una vez,
en su primera pull request. Informa de los problemas de seguridad en privado: [SECURITY.md](SECURITY.md).

### Colaboradores

Gracias a todas las personas que han mejorado NeuralGTR. → [Todos los colaboradores](https://neuralgtr.com/contributors)

<a href="https://github.com/NeuralGTR/NeuralGTR/graphs/contributors">
  <img alt="Las personas que han contribuido a NeuralGTR" src="https://contrib.rocks/image?repo=NeuralGTR/NeuralGTR&max=100&columns=12">
</a>

<p align="center">
  <a href="https://discord.gg/GC95BDGfcW" title="Discord"><img alt="Discord" src="https://img.shields.io/badge/-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/neuralgtr" title="X"><img alt="X" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=x&logoColor=white"></a>
  <a href="https://www.instagram.com/neuralgtr" title="Instagram"><img alt="Instagram" src="https://img.shields.io/badge/-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
  <a href="https://www.tiktok.com/@neuralgtr_" title="TikTok"><img alt="TikTok" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>
  <a href="https://www.youtube.com/@neuralgtr" title="YouTube"><img alt="YouTube" src="https://img.shields.io/badge/-FF0000?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

## Licencia

Copyright (c) 2026 Cemal Shabinas. [GNU AGPL v3.0](LICENSE) (`AGPL-3.0-only`). El nombre y el logotipo de NeuralGTR
no están cubiertos por la licencia: los forks son bienvenidos con su propio nombre ([política de marcas](TRADEMARKS.md)).
