import { RoomManager } from './network/RoomManager';
import { LobbyUI } from './ui/LobbyUI';
import { HostGameView } from './ui/HostGameView';
import { PlayerGameView } from './ui/PlayerGameView';

document.addEventListener('DOMContentLoaded', () =>
{
    const appContainer = document.getElementById('app');
    const roomManager = new RoomManager();

    const lobbyUI = new LobbyUI(appContainer, roomManager);

    const handleReturnHome = (message = '') =>
    {
        hostGameView.hide();
        playerGameView.hide();
        lobbyUI.showHome(message);
    };

    const hostGameView = new HostGameView(appContainer, roomManager, {
        onCloseRoom: () => handleReturnHome()
    });

    const playerGameView = new PlayerGameView(appContainer, roomManager, {
        onLeaveRoom: () => handleReturnHome()
    });

    roomManager.on('state', (state) =>
    {
        if (!state)
        {
            handleReturnHome();
            return;
        }

        if (state.phase === 'waiting')
        {
            hostGameView.hide();
            playerGameView.hide();
            lobbyUI.showWaiting(state);
            return;
        }

        lobbyUI.hide();
        if (state.role === 'host')
        {
            playerGameView.hide();
            hostGameView.render(state);
        }
        else
        {
            hostGameView.hide();
            playerGameView.render(state);
        }
    });

    roomManager.on('notice', ({ message }) =>
    {
        playerGameView.showNotice(message);
    });

    roomManager.on('emojiRain', (payload) =>
    {
        hostGameView.spawnFallingEmoji(payload?.emoji);
    });

    roomManager.on('roomClosed', ({ reason }) =>
    {
        handleReturnHome(reason || 'The room was closed.');
    });
});
