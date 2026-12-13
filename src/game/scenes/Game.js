import { Scene } from 'phaser';

const TITLE_COLORS = [
    '#ffffff',
    '#ffe066',
    '#ff6b6b',
    '#69db7c',
    '#f783ac',
    '#ffa94d',
    '#e599f7'
];

export class Game extends Scene
{
    constructor ()
    {
        super('Game');
        this.tapCount = 0;
        this.colorIndex = 0;
    }

    create ()
    {
        const centerX = this.scale.width / 2;
        const centerY = this.scale.height / 2;

        const titleText = this.add.text(centerX, centerY - 40, 'Hello World - ToriPeli', {
            fontFamily: 'Arial Black',
            fontSize: 48,
            color: TITLE_COLORS[this.colorIndex],
            stroke: '#000000',
            strokeThickness: 8,
            align: 'center'
        }).setOrigin(0.5);

        const counterText = this.add.text(centerX, centerY + 40, 'Taps: 0', {
            fontFamily: 'Arial Black',
            fontSize: 36,
            color: '#ffffff',
            stroke: '#000000',
            strokeThickness: 6,
            align: 'center'
        }).setOrigin(0.5);

        this.input.on('pointerdown', () =>
        {
            this.tapCount += 1;
            this.colorIndex = (this.colorIndex + 1) % TITLE_COLORS.length;

            counterText.setText(`Taps: ${this.tapCount}`);
            titleText.setColor(TITLE_COLORS[this.colorIndex]);
        });
    }
}
