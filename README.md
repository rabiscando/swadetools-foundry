# RPGnautas - SWADETools (Foundry VTT v14 + SWADE v6.0.4)

Módulo integrador oficial entre a API do **SWADEtools** (`https://apiswadetools.rpgnautas.com.br/` / `http://localhost:3030/api/v1/`) e o Foundry VTT v14 com sistema SWADE v6+.

## Instalação no Foundry VTT
1. No Foundry VTT, abra **Add-on Modules** (Módulos) -> **Install Module** (Instalar Módulo).
2. No campo **Manifest URL**, cole:
   https://github.com/rabiscando/swadetools-foundry/releases/latest/download/module.json
3. Clique em **Install** e ative **RPGnautas - SWADETools** no mundo desejado (desative o antigo módulo `sfc` / `SWADE Fantasy Currencies`, caso esteja instalado, pois a economia nativa já está integrada).

## Recursos
- Login autenticado (JWT) com seleção de servidor (Produção ou Local).
- Navegação hierárquica na aba **Compêndios**: **Fonte / Cenário -> Tipo -> Seleção total ou individual**.
- Abas dedicadas para **Meus Personagens & NPCs**, **Campanhas**, **Homebrew** e **Configurações**.
- Conversão completa para DataModels do SWADE v6.0.4 (`character`, `npc`, `vehicle`, `weapon`, `armor`, `shield`, `gear`, `consumable`, `edge`, `hindrance`, `power`, `skill`, `ability`, `ancestry`, `action`, `RollTable`, `JournalEntry`, `Cards`).
- Importação para pastas organizadas no Mundo (`SWADEtools / Cenário / Categoria`) ou Compêndios do Mundo, com controle de conflitos (*Atualizar*, *Pular*, *Criar cópia*).
- Hidratação automática completa (`ItemHydrator`) para NPCs, bestiário e PJs: busca automaticamente descrições, estatísticas, modificadores e ícones nos catálogos do SWADEtools.
- Sincronização bidirecional em tempo real via Socket.IO (`SwadeToolsRealtimeSync`, política *Última alteração vence*) para fichas vinculadas de PJs e NPCs de campanha/jogadores.
- Regras da Casa & Campanha (`WorldRulesBridge` + `HouseRulesEngine`): **Recipiente Confortável** (-50% peso), **Sistema Bancário** virtual (peso zero), **Dado de Munição** na recarga (`swadePreReloadWeapon`), alerta de **Vantagens de Antecedente nos Avanços**, ponte para regras de ambientação do SWADE v6 e **Sistema Nativo de Moedas do Mundo** (suporte a múltiplas moedas personalizadas, itens físicos com peso no inventário, conversor/câmbio automático e migração automática de dados legados do antigo `sfc`).
- Namespace próprio (`game.swadetoolsApi`) para coexistência segura com o módulo comunitário `swade-tools`.
