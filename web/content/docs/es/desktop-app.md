---
title: La app de escritorio
description: NeuralGTR Desktop para macOS, Windows y Linux: modelos locales, NeuralGTR Code, acceso al equipo y control de la pantalla. Disponibilidad y primer uso.
section: apps
order: 10
reviewed: 2026-12-29
sources: docs/product/desktop-core.md
translated: 07cba5d31e1c9bca
---

NeuralGTR Desktop es la forma principal de usar NeuralGTR: todo el espacio de trabajo como una app en tu equipo, más lo que un navegador no puede hacer.

## Disponibilidad

Descárgala desde la [página de descarga](https://neuralgtr.com/download). Funciona en procesadores Intel, AMD y Arm. En un Mac también puedes instalarla con Homebrew: `brew install --cask neuralgtr/tap/neuralgtr`. En Windows puedes hacerlo con winget: `winget install NeuralGTR.NeuralGTR`.

| Sistema | Necesita | Archivo |
| --- | --- | --- |
| Mac | macOS 13.5 o posterior | `.dmg`, uno para Apple silicon y otro para Intel |
| Windows | Windows 10 (versión 1809) o posterior | instalador |
| Linux | Ubuntu 22.04, Debian 12, Fedora 36 o posterior; en Arm, Ubuntu 24.04, Debian 13, Fedora 40 o posterior | `.deb`, `.rpm`, AppImage, `.tar.xz`, Flatpak, Snap o una receta para Arch |

El instalador de Windows aún no está firmado, así que Windows puede avisarte la primera vez: elige **Más información → Ejecutar de todas formas**. Si el **Control inteligente de aplicaciones** (Smart App Control) está activado en Windows 11, puede bloquear el instalador, y Windows no permite hacer una excepción para una sola app. La página de descarga muestra el SHA-256 del archivo, para que compruebes que tienes el correcto.

El Flatpak y, en Ubuntu 24.04 o posterior, la AppImage y el `.tar.xz` piden tu contraseña para configurar el navegador integrado, y otra vez cuando una actualización trae una versión nueva de él. Hasta entonces, los sitios web se abren en tu propio navegador.

## Actualizaciones

- **Mac, Windows y AppImage:** la app descarga una nueva versión en segundo plano y la instala cuando la cierras, o al momento si eliges **Reiniciar ahora**. Nada de lo que tengas en marcha se corta sin preguntar.
- **`.deb` y `.rpm`:** las nuevas versiones llegan con las actualizaciones de tu sistema. Al instalar el paquete se añade nuestro repositorio para ello.
- **`.tar.xz`, Flatpak, Snap y Arch:** la app te avisa cuando sale una nueva versión, y la instalas sobre la que tienes.

Una AppImage o el `.tar.xz` no añade nada a tu sistema por sí sola. **Ajustes → General → Mostrar en el menú de aplicaciones** pone NeuralGTR ahí y le permite abrir sus enlaces.

Una nueva versión llega a todos en una semana más o menos. **Buscar actualizaciones…** en el menú de la app (en el menú **Archivo** en Windows y Linux) la trae ya.

## Qué añade a la app web

- **[Modelos locales](/local-models)**: descarga un modelo y ejecútalo en tu equipo, para que los chats nunca salgan de él.
- **[NeuralGTR Code](/code)**: un agente de programación que trabaja en una carpeta de tu equipo.
- **[Acceso al equipo y control de la pantalla](/computer-access)**: el modelo puede ejecutar comandos, leer y escribir archivos y usar tus apps, con tu permiso.
- **[Tu teléfono y otros navegadores](/phone-and-remote)**: sigue y dirige sesiones de Code lejos de tu mesa.
- **Un navegador integrado**: abre cualquier sitio web junto a tu sesión de Code, con pestañas e inicios de sesión guardados, y deja que el agente use un sitio cuando lo permitas. Sus opciones están en **Ajustes → Navegador**. Los vídeos que un sitio web solo ofrece en MP4 todavía no se reproducen en los Mac con procesador Intel.
- **Pestañas y ventanas para Code**: ten varias sesiones abiertas en pestañas o mueve una a su propia ventana.
- **Vista previa de archivos**: PDF, Word, Excel, PowerPoint, imágenes y texto se abren dentro de la app.
- **Lista cuando inicias sesión en tu equipo**: **Ajustes → General → Abrir al iniciar sesión** abre la app por ti. Está desactivado hasta que lo actives.
- **Tu aspecto y tus teclas**: elige un tema en **Ajustes → Apariencia** y cambia los atajos en **Ajustes → Atajos de teclado**.
- No necesitas cuenta: la app funciona por completo en tu equipo. Iniciar sesión es opcional y añade los proveedores y la sincronización de tu cuenta.

## Primer uso

La primera vez que se abre, la app se configura en unos pocos pasos cortos:

1. **Su aspecto**: sistema, claro, oscuro o un tema de color.
2. **Con cuenta o sin ella**: no la necesitas. Mantiene tus chats iguales en todos tus dispositivos, con una copia por si pierdes este equipo, y añade chats programados y compartidos. Eliges qué se puede guardar en ella antes de iniciar sesión.
3. **Qué está activado** (desde la versión 0.8.0): Local Anywhere, la API local para otras apps, la memoria, la búsqueda web automática, el acceso al equipo y las estadísticas de uso, cada uno con su interruptor.
4. **Dónde se ejecutan tus chats**:

| Opción | Qué pasa | Adónde van los mensajes |
| --- | --- | --- |
| **En este equipo** (recomendado) | Un modelo recomendado para tu equipo se descarga y arranca con un clic | A ningún sitio: se quedan en tu equipo |
| **Con tu propia clave de API** | Conectas un proveedor | A ese proveedor, según sus condiciones |
| **Modelos alojados de NeuralGTR** | Los chats usan el modelo alojado por defecto | A nuestros servidores, para responderlos |

Puedes cambiar de idea cuando quieras: el modelo en el selector de modelos y lo demás en **Ajustes**.

## En Linux con Wayland

La app funciona a través de XWayland, que la mayoría de los escritorios incluyen. Sin él, los diagramas, las vistas previas de HTML y Python en los chats los muestra el navegador integrado, una vez configurado. En una pantalla con una escala como 125 %, el texto puede verse un poco borroso.

## Solución de problemas

**Ayuda → Solución de problemas** tiene los registros y un informe de errores privado. Consulta [Solución de problemas](/troubleshooting).
