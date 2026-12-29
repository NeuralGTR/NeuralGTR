---
title: La app de escritorio
description: NeuralGTR Desktop para macOS, Windows y Linux: modelos locales, NeuralGTR Code, acceso al equipo y control de la pantalla. Disponibilidad y primer uso.
section: apps
order: 10
reviewed: 2026-12-22
sources: docs/product/desktop.md
translated: 115837126d54e671
---

NeuralGTR Desktop es la forma principal de usar NeuralGTR: todo el espacio de trabajo como una app en tu equipo, más lo que un navegador no puede hacer.

## Disponibilidad

Descárgala para macOS (13 o posterior), Windows (10 o posterior) y Linux desde la [página de descarga](https://neuralgtr.com/download). En un Mac también puedes instalarla con Homebrew: `brew install --cask neuralgtr/tap/neuralgtr`.

La app se mantiene al día sola. En macOS y Windows descarga la nueva versión en segundo plano y pregunta antes de reiniciarse, para no cortar nada de lo que tengas en marcha. En Linux te avisa cuando sale una nueva versión y abre su descarga; instálala encima de la antigua y tus chats y ajustes se mantienen. **Buscar actualizaciones…** en el menú de la app lo comprueba en ese momento. El instalador de Windows aún no tiene firma de código, así que Windows puede avisarte la primera vez: elige **Más información → Ejecutar de todas formas**.

## Qué añade a la app web

- **[Modelos locales](/local-models)**: descarga un modelo y ejecútalo en tu equipo, para que los chats nunca salgan de él.
- **[NeuralGTR Code](/code)**: un agente de programación que trabaja en una carpeta de tu equipo.
- **[Acceso al equipo y control de la pantalla](/computer-access)**: el modelo puede ejecutar comandos, leer y escribir archivos y usar tus apps, con tu permiso.
- **[Tu teléfono y otros navegadores](/phone-and-remote)**: sigue y dirige sesiones de Code lejos de tu mesa.
- **Un navegador integrado**: abre cualquier sitio web junto a tu sesión de Code, con pestañas e inicios de sesión guardados, y deja que el agente use un sitio cuando lo permitas. Sus opciones están en **Ajustes → Navegador**.
- **Pestañas y ventanas para Code**: ten varias sesiones abiertas en pestañas o mueve una a su propia ventana.
- **Vista previa de archivos**: PDF, Word, Excel, PowerPoint, imágenes y texto se abren dentro de la app.
- **Tu aspecto y tus teclas**: elige un tema en **Ajustes → Apariencia** y cambia los atajos en **Ajustes → Atajos de teclado**.
- No necesitas cuenta: la app funciona por completo en tu equipo. Iniciar sesión es opcional y añade los proveedores y la sincronización de tu cuenta.

## Primer uso

La primera vez que se abre, la app pregunta **¿Dónde se deben ejecutar tus chats?**

| Opción | Qué pasa | Adónde van los mensajes |
| --- | --- | --- |
| **En este equipo** (recomendado) | Un modelo recomendado para tu equipo se descarga y arranca con un clic | A ningún sitio: se quedan en tu equipo |
| **Con tu propia clave de API** | Conectas un proveedor | A ese proveedor, según sus condiciones |
| **Modelos alojados de NeuralGTR** | Los chats usan el modelo alojado por defecto | A nuestros servidores, para responderlos |

Puedes cambiar de idea cuando quieras en el selector de modelos.

## Solución de problemas

**Ayuda → Solución de problemas** tiene los registros y un informe de errores privado. Consulta [Solución de problemas](/troubleshooting).
