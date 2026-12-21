---
title: Privacidad
description: Qué hace NeuralGTR con tus chats: dónde se guardan, adónde van con cada tipo de modelo, qué está cifrado y qué no hacemos nunca.
section: privacy
order: 0
reviewed: 2026-12-10
sources: docs/product/direction.md, docs/product/sync.md, docs/product/providers.md
translated: 247a84c5bda56670
---

NeuralGTR es privado por defecto. Esta página explica con claridad qué pasa con tus chats, límites incluidos.

## Adónde van tus chats

Depende del modelo que elijas, y el botón del modelo siempre muestra cuál es:

| Modelo | Adónde va un chat |
| --- | --- |
| **En este equipo** (app de escritorio) | A ningún sitio. Nunca sale de tu equipo. Si busca en la web, las palabras de búsqueda van al buscador ([Búsqueda web](/web-search#in-the-desktop-app)). |
| **Tu equipo, desde tu teléfono** ([Local Anywhere](/local-anywhere)) | A tu equipo, cifrado de extremo a extremo. Nuestro relé lo transmite y no puede leerlo. |
| **Tu propio proveedor** | Directamente a esa empresa, con tu clave. Se aplica su propia política de datos. |
| **Modelos abiertos alojados** | A nuestros servidores, donde el modelo lo responde. Funcionan en servidores que controlamos, no a través del servicio de IA de otra empresa. |

## Lo que prometemos

- **No necesitas cuenta.** Los invitados chatean sin ella, y sus chats se quedan en su navegador.
- **No entrenamos con tus chats.**
- **El texto de los mensajes no se escribe en los registros de nuestro servidor.**
- **Los datos sincronizados están cifrados** con una clave propia cuando inicias sesión.
- **Los chats privados nunca salen de tu dispositivo**, ni siquiera para sincronizarse.
- **El código es de código abierto** (AGPL-3.0), y puedes alojar toda la app tú mismo, modelos incluidos.

## Lo que el cifrado hace y lo que no

Tus chats, memorias y ajustes sincronizados se cifran en nuestro servidor con tu propia clave, lo que los protege si se lee la base de datos o una copia de seguridad. Es cifrado en el servidor: el servidor en marcha puede descifrarlos para devolvértelos, y ve cada mensaje mientras lo pasa al modelo. Si quieres un chat que nunca llegue a ningún servidor, usa un [modelo local](/local-models) en un chat privado.

## Tus propias claves

Las claves de los proveedores son secretos: se guardan en tu navegador o cifradas en tu cuenta, nunca se registran y nunca se devuelven a tu navegador después de guardarlas. Consulta [Usa tu propio proveedor](/providers#where-your-key-is-kept).

## Voz

Qué motor de voz oye tu voz depende de tu navegador y de tu configuración. Consulta [Voz](/voice#where-your-audio-goes).
