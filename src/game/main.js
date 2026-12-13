import { Game as MainGame } from './scenes/Game';
import { AUTO, Scale, Game } from 'phaser';

// Find out more information about the Game Config at:
// https://docs.phaser.io/api-documentation/typedef/types-core#gameconfig
const config = {
    type: AUTO,
    width: 1024,
    height: 768,
    parent: 'game-container',
    backgroundColor: '#e6323b',
    scale: {
        mode: Scale.FIT,
        autoCenter: Scale.CENTER_BOTH
    },
    scene: [
        MainGame
    ]
};

const StartGame = (parent, context = {}) =>
{
    return new Game({
        ...config,
        parent,
        callbacks: {
            preBoot: (game) =>
            {
                game.registry.set('roomState', context.roomState || null);
                game.registry.set('roomManager', context.roomManager || null);
                game.registry.set('onBackToLobby', context.onBackToLobby || null);
            }
        }
    });
};

export default StartGame;
