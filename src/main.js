import StartGame from './game/main';
import { RoomManager } from './network/RoomManager';
import { LobbyUI } from './ui/LobbyUI';

document.addEventListener('DOMContentLoaded', () =>
{
    const appContainer = document.getElementById('app');
    const gameContainer = document.getElementById('game-container');
    const roomManager = new RoomManager();
    let phaserGame = null;

    const cleanupGame = () =>
    {
        if (phaserGame)
        {
            phaserGame.destroy(true);
            phaserGame = null;
        }
        gameContainer.classList.add('is-hidden');
    };

    const handleBackToLobby = () =>
    {
        roomManager.leaveRoom(true);
        cleanupGame();
        lobbyUI.show();
    };

    roomManager.on('roomClosed', () =>
    {
        cleanupGame();
    });

    const lobbyUI = new LobbyUI(appContainer, roomManager, {
        onGameStart: (roomState) =>
        {
            gameContainer.classList.remove('is-hidden');

            if (phaserGame)
            {
                phaserGame.destroy(true);
                phaserGame = null;
            }

            phaserGame = StartGame('game-container', {
                roomState,
                roomManager,
                onBackToLobby: handleBackToLobby
            });
        }
    });
});
