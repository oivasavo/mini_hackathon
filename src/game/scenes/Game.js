import { Scene } from 'phaser';

const TITLE_COLORS = [
    '#ffffff',
    '#ffe066',
    '#ffd8a8',
    '#69db7c',
    '#b2f2bb',
    '#e599f7'
];

export class Game extends Scene {
    constructor() {
        super('Game');
        this.tapCount = 0;
        this.colorIndex = 0;
    }

    create() {
        this.tapCount = 0;
        this.colorIndex = 0;

        const centerX = this.scale.width / 2;
        const centerY = this.scale.height / 2;
        const roomState = this.registry.get('roomState');
        const onBackToLobby = this.registry.get('onBackToLobby');

        const titleText = this.add.text(centerX, centerY - 70, 'Hello World - toriPeli Beta', {
            fontFamily: 'Arial Black',
            fontSize: 48,
            color: TITLE_COLORS[this.colorIndex],
            stroke: '#7a0f16',
            strokeThickness: 8,
            align: 'center'
        }).setOrigin(0.5);

        const counterText = this.add.text(centerX, centerY + 10, 'Taps: 0', {
            fontFamily: 'Arial Black',
            fontSize: 36,
            color: '#ffffff',
            stroke: '#7a0f16',
            strokeThickness: 6,
            align: 'center'
        }).setOrigin(0.5);

        if (roomState && roomState.code) {
            const playerNames = (roomState.players || [])
                .map((p) => (p.isHost ? `${p.name} (host)` : p.name))
                .join(', ');

            this.add.text(
                centerX,
                centerY + 95,
                `Room ${roomState.code}  •  ${roomState.players.length} ${roomState.players.length === 1 ? 'player' : 'players'}`,
                {
                    fontFamily: 'Arial',
                    fontSize: 26,
                    fontStyle: 'bold',
                    color: '#fff1f2',
                    align: 'center'
                }
            ).setOrigin(0.5);

            this.add.text(centerX, centerY + 135, playerNames, {
                fontFamily: 'Arial',
                fontSize: 22,
                color: '#ffe1e3',
                align: 'center',
                wordWrap: { width: 860 }
            }).setOrigin(0.5);
        }

        let backBtn = null;
        if (typeof onBackToLobby === 'function') {
            backBtn = this.add.text(28, 24, '← Back to Lobby', {
                fontFamily: 'Arial',
                fontSize: 22,
                fontStyle: 'bold',
                color: '#e6323b',
                backgroundColor: '#ffffff',
                padding: { x: 14, y: 8 }
            }).setInteractive({ useHandCursor: true });

            backBtn.on('pointerdown', (_pointer, _localX, _localY, event) => {
                event.stopPropagation();
                onBackToLobby();
            });
        }

        this.input.on('pointerdown', (_pointer, currentlyOver) => {
            if (backBtn && currentlyOver.includes(backBtn)) {
                return;
            }

            this.tapCount += 1;
            this.colorIndex = (this.colorIndex + 1) % TITLE_COLORS.length;

            counterText.setText(`Taps: ${this.tapCount}`);
            titleText.setColor(TITLE_COLORS[this.colorIndex]);
        });
    }
}
