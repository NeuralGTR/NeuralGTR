---
title: Contas e sincronização
description: Uma conta opcional do NeuralGTR sincroniza seus chats, memórias e configurações entre dispositivos, com criptografia, e adiciona chaves de acesso, compartilhamento e chats agendados.
section: privacy
order: 10
reviewed: 2026-11-30
sources: docs/product/accounts.md, docs/product/sync.md
translated: a4bf75a3a48536f8
---

Você nunca precisa de uma conta para conversar. Entrar adiciona algumas coisas que precisam de um único lugar para guardar seus dados.

## O que uma conta adiciona

- **Sincronização**: seus chats, projetos, memórias e configurações em todos os dispositivos em que você entrar.
- **Suas chaves de provedor** na sua conta, criptografadas, em vez de em um só navegador ([Traga seu próprio provedor](/providers)).
- **Chats compartilhados** com outras pessoas ([Chats compartilhados e em grupo](/sharing)).
- **Chats agendados** que rodam no horário que você escolher.

Cada um desses recursos tem uma chave em **Configurações → Seus dados**, no navegador e no app para desktop, para você desativar o que não quiser naquele dispositivo.

## O que é sincronizado

Chats salvos (com os anexos), projetos, memórias e configurações. Sua localização fica em cada dispositivo, e **chats privados nunca são sincronizados**.

Cada conta tem a própria chave de criptografia. Os dados sincronizados são criptografados com ela no nosso servidor, então uma cópia do banco de dados ou um backup não pode ser lido. É uma criptografia no servidor, então o servidor em funcionamento consegue lê-los para devolvê-los a você; veja [Privacidade](/privacy#what-encryption-does-and-doesnt-do).

Quando você sai, as cópias do navegador são removidas (depois de uma última sincronização), para que a próxima pessoa naquele computador não as veja. Se você desativou a sincronização ali, os chats que nunca foram sincronizados continuam.

## Como manter sua conta segura

Em **Conta**:

- **Chaves de acesso**: entre com sua impressão digital, rosto ou PIN do dispositivo em vez de uma senha.
- **Verificação em duas etapas** com um app autenticador, com códigos de recuperação.
- **Dispositivos conectados**: todos os lugares em que você está conectado, cada um com **Sair**.
- **Atividade recente**: logins e alterações de segurança. Um login de um tipo novo de dispositivo fica marcado.

Senhas novas são verificadas em vazamentos de dados conhecidos.

## Seus dados

Os dois ficam em **Configurações → Seus dados**. **Exportar dados da conta** baixa tudo: seu perfil, dispositivos, uso e seus chats, projetos, memórias e configurações sincronizados. **Excluir conta** exclui tudo, incluindo a chave de criptografia.
