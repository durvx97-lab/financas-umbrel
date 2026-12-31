# Finanças no Umbrel

Loja comunitária do umbrelOS com o servidor de sincronização do app Finanças para Android. Este repositório não contém dados nem códigos: eles são criados no Umbrel.

1. No Umbrel: App Store › ⋯ › Community App Stores › cole o endereço deste repositório › instale **Finanças**.
2. Abra o Finanças no Umbrel e digite o servidor e o código no celular, em Perfil e ajustes › Sincronização.

| Porta | Uso |
|---|---|
| 8370 | Sincronização, com o conteúdo cifrado pelo código |
| 8371 | Página com o código, atrás do login do Umbrel |

Os dados ficam em `data/estado.json`, com cópias diárias em `data/copias/`. Desinstalar o app no Umbrel apaga essa pasta.