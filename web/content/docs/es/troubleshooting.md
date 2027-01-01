---
title: Solución de problemas
description: Soluciona problemas habituales de NeuralGTR: primeras respuestas lentas, un proveedor que no conecta, modelos locales que no arrancan y cómo hacer un informe de errores privado.
section: help
order: 0
reviewed: 2026-12-27
sources: docs/operations/troubleshooting.md, docs/product/web.md#waiting, docs/product/providers.md
translated: 1417d714e640d6b5
---

La mayoría de los problemas tienen una solución rápida. Si el tuyo no está aquí, un informe de errores nos ayuda a encontrarlo.

## La primera respuesta tarda

Los modelos alojados se apagan cuando nadie los usa. Tras un rato sin actividad, el primer mensaje espera a que arranque uno, y el chat muestra **Iniciando la GPU…**. Las respuestas siguientes son rápidas. Con tu propio proveedor, el chat indica que está esperando al proveedor; si dura mucho, consulta la página de estado del proveedor.

## Un proveedor no conecta

- Pulsa **Probar la conexión** en **Ajustes → Modelos** para ver el error del propio proveedor.
- Comprueba que la clave sigue siendo válida y tiene saldo con el proveedor.
- Para un servidor local como Ollama, comprueba que está en marcha y usa la app de escritorio: la app web alojada no puede llegar a tu equipo.

## «Has llegado al límite»

Los modelos alojados tienen un margen de uso. El mensaje dice cuándo se libera. Tus propias claves de proveedores y los modelos locales no tienen margen ([Modelos alojados](/hosted-models#the-usage-allowance)).

## Un modelo local no arranca

La app de escritorio trae su propio llama.cpp, así que no hay nada que instalar. Si la app dice que falta llama-server, reinstala la app desde la [página de descarga](/desktop-app). Si un modelo aparece como **Puede no caber**, prueba uno más pequeño ([Modelos locales](/local-models#will-it-fit)).

## Un vídeo MP4 no se reproduce en Linux

El navegador integrado reproduce los vídeos MP4 con el FFmpeg instalado en tu ordenador. Instálalo y reinicia la aplicación:

- **Ubuntu y Debian:** `sudo apt install ffmpeg`
- **Fedora:** su propio FFmpeg no incluye H.264, que usan la mayoría de los vídeos MP4. Activa [RPM Fusion](https://rpmfusion.org/Configuration) y después `sudo dnf install libavcodec-freeworld`
- **openSUSE:** FFmpeg del repositorio [Packman](https://en.opensuse.org/Additional_package_repositories)
- **Arch:** `sudo pacman -S ffmpeg`

## En una red de empresa

Errores como `unable to get local issuer certificate` significan que hay un proxy o un certificado de la empresa en medio. La app de escritorio y `ngtr` pueden usar el proxy y los certificados de tu red.

## Registros e informes de errores

| | App de escritorio | `ngtr` |
| --- | --- | --- |
| Registros | **Ayuda → Solución de problemas → Mostrar registros** | `ngtr debug logs` |
| Informe de errores | **Ayuda → Solución de problemas → Guardar informe de errores…** | `ngtr debug report` |

Los registros solo contienen errores y advertencias, nunca lo que escribisteis tú o el modelo, y nunca claves. Un informe de errores es un archivo que se guarda en tu equipo y nunca se sube. Deja fuera tus chats, archivos y claves, y oculta tu nombre de usuario, tus direcciones de correo y tus tokens. Léelo antes de adjuntarlo a una issue.
