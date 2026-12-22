---
title: ngtr y VS Code
description: Chatea y programa en la terminal con ngtr, inicia sesión en tu cuenta, añade tus propios modelos y ábrelo junto a VS Code, Cursor o VSCodium.
section: apps
order: 30
reviewed: 2026-12-22
sources: docs/product/code.md#ngtr, docs/product/code.md#in-your-editor-ngtr-acp, docs/product/remote.md#a-server-ngtr-serve, docs/product/remote.md#projects-over-ssh-and-in-wsl, docs/product/vscode.md, docs/product/local-models.md#starting-a-coding-tool-on-your-local-models
translated: c98b357b263fe554
---

`ngtr` es [NeuralGTR Code](/code) en la terminal: el mismo agente, las mismas herramientas y reglas de seguridad que en la app de escritorio, en la carpeta donde lo inicias. También hace chats sencillos con `ngtr chat`. La extensión de VS Code lo abre junto a tu editor.

## Disponibilidad

`ngtr` viene con la app de escritorio, o se instala por separado con `npm install -g @neuralgtr/ngtr` o `brew install neuralgtr/tap/ngtr`. Necesita Node.js 22 o posterior. La extensión de VS Code llegará pronto; hasta entonces, los desarrolladores pueden compilarla desde el [código fuente](https://github.com/NeuralGTR/NeuralGTR).

## Usar ngtr

```bash
ngtr                                 # hablar con el agente en esta carpeta
ngtr -p "fix the failing test"       # una tarea; imprime la respuesta y sale
ngtr -c                              # seguir con la última sesión de esta carpeta
ngtr stats                           # sesiones, tokens y coste en esta carpeta
ngtr chat                            # un chat sencillo con un modelo (ngtr chat -p "…" para una pregunta)
git diff | ngtr chat "review this"   # la entrada por tubería va con la pregunta
```

## Tu cuenta y tus propios modelos

De entrada, `ngtr` usa neuralgtr.com como invitado, igual que la app del navegador. `ngtr login` inicia sesión en tu cuenta desde el navegador, para que use los modelos, las claves y el margen de uso de tu cuenta; `ngtr logout` cierra la sesión. Su sesión puede chatear y programar, pero no puede cambiar tu cuenta.

`ngtr models add` añade tus propios modelos. `ngtr` los llama directamente desde tu equipo, así que sus claves nunca salen de él, y también funciona un servidor de modelos en tu equipo:

```bash
ngtr models add anthropic                         # pide tu clave sin mostrarla
ngtr models add http://127.0.0.1:11434/v1 --name ollama
ngtr models                                       # todos los modelos que ngtr puede usar
```

Opciones útiles:

| Opción | Qué hace |
| --- | --- |
| `--model <id>` | El modelo que se usa. |
| `--mode <mode>` | `ask` (por defecto), `auto-edit`, `full-auto` o `plan`. Consulta [Permisos y el sandbox](/code-permissions). |
| `--sandbox` | Ejecutar los comandos en el sandbox. |
| `--server <url>` | Otro servidor de NeuralGTR, como uno que alojes tú. |
| `--standalone` | Sin servidor de NeuralGTR: usa las claves de proveedores de tu entorno. |
| `--file <path>` | Adjuntar un archivo al primer mensaje. |
| `--language <id>` | El idioma de `ngtr` en esta ejecución. `/language` dentro de `ngtr` lo cambia de forma permanente. |

`ngtr -p "…" --output-format json` imprime un único resultado JSON al final, para scripts y CI.

## Modelos locales en otras herramientas

Con **API local para otras apps** activada en la app de escritorio, `ngtr launch` inicia otra herramienta de programación con un [modelo local](/local-models), sin cambiar los ajustes de esa herramienta: Claude Code, Codex, opencode, Copilot CLI, Aider y más. Ejecútalo solo para elegir de la lista, o indica la herramienta, como en `ngtr launch codex`. **Usa tus modelos en otras apps**, en **Ajustes → Modelos**, muestra la misma lista con un comando para copiar.

## En tu editor, en un navegador o en otro equipo

`ngtr acp` ejecuta el agente dentro de Zed, un IDE de JetBrains u otro editor compatible con el Agent Client Protocol. En la app de escritorio, **Ajustes → Code → Usa Code en tu editor** tiene la configuración para copiar.

`ngtr serve` abre Code en un navegador desde un equipo o servidor sin ventana. Su terminal muestra la dirección y un código de un solo uso para dar acceso a tu navegador. Solo responde en ese equipo, salvo que indiques otra cosa.

`ngtr ssh` trabaja en un proyecto de otro equipo con tu propia configuración de SSH, y `ngtr wsl` en una distribución de WSL en Windows. En la app de escritorio, usa **Abrir en otro equipo** en Code. Se te pregunta antes de instalar nada allí, y los modelos son los configurados en ese equipo.

```bash
ngtr serve                # esta carpeta: http://127.0.0.1:4790
ngtr ssh devbox ~/site    # en otro equipo
```

## En VS Code

Pulsa **Cmd+Alt+G** (**Ctrl+Alt+G** en Windows y Linux), o ejecuta **NeuralGTR: Open ngtr with this file** desde la paleta de comandos. `ngtr` se abre en una terminal junto al editor, en la carpeta de tu proyecto, con el archivo abierto o las líneas que seleccionaste ya en el cuadro de mensaje.

Necesita VS Code 1.146 o posterior. Los editores basados en VS Code, como Cursor, VSCodium y Windsurf, funcionan igual.

Tus modelos locales también pueden responder en el chat propio de VS Code, con la misma extensión. Ejecuta **NeuralGTR: Definir la clave de la API local** desde la paleta de comandos y pega la clave que muestra la app de escritorio; los modelos aparecerán en el selector del chat.
