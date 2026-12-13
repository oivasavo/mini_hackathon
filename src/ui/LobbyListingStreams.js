import { TORI_LISTINGS } from '../data/toriListings.js';

const STREAM_SPEED_PX_PER_SEC = 76;
const CARD_GAP_PX = 18;
const CARD_ASPECT_RATIO = 3 / 4; // height / width (4:3 landscape tiles)
const MAX_DT_SEC = 0.1;

function shuffleArray (arr)
{
    for (let i = arr.length - 1; i > 0; i -= 1)
    {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

/**
 * Renders two vertical decorative streams of random Tori listing pictures
 * on the left (moving up) and right (moving down) sides of the host waiting room.
 *
 * - Pictures enter smoothly from outside the viewport once `start()` is called.
 * - Calling `stopSpawning()` stops new pictures from entering while letting
 *   existing on-screen pictures continue moving until they exit the screen.
 * - Calling `clear()` immediately removes all pictures and stops animation.
 */
export class LobbyListingStreams
{
    constructor (leftColumnEl, rightColumnEl, headerEl = null)
    {
        this.leftCol = leftColumnEl;
        this.rightCol = rightColumnEl;
        this.headerEl = headerEl;

        this.allImages = [...new Set(
            TORI_LISTINGS
                .map((item) => item && item.image)
                .filter(Boolean)
        )];

        this._deck = [];
        this._deckIndex = 0;
        this._lastImage = null;

        this.spawning = false;
        this._rafId = null;
        this._lastFrameAt = 0;

        this.leftItems = [];  // moving UP (spawns at bottom, exits at top)
        this.rightItems = []; // moving DOWN (spawns at top, exits at bottom)
    }

    start ()
    {
        if (this.allImages.length === 0)
        {
            return;
        }

        this.spawning = true;
        this._ensureLoop();
    }

    stopSpawning ()
    {
        this.spawning = false;
    }

    clear ()
    {
        this.spawning = false;
        if (this._rafId !== null)
        {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        this._lastFrameAt = 0;

        for (const item of this.leftItems)
        {
            item.el.remove();
        }
        for (const item of this.rightItems)
        {
            item.el.remove();
        }
        this.leftItems = [];
        this.rightItems = [];
    }

    _nextRandomImage ()
    {
        if (this.allImages.length === 0)
        {
            return null;
        }

        if (this._deckIndex >= this._deck.length)
        {
            this._deck = shuffleArray([...this.allImages]);
            if (this._deck.length > 1 && this._deck[0] === this._lastImage)
            {
                const swapIdx = 1 + Math.floor(Math.random() * (this._deck.length - 1));
                [this._deck[0], this._deck[swapIdx]] = [this._deck[swapIdx], this._deck[0]];
            }
            this._deckIndex = 0;
        }

        const src = this._deck[this._deckIndex];
        this._deckIndex += 1;
        this._lastImage = src;
        return src;
    }

    _ensureLoop ()
    {
        if (this._rafId !== null)
        {
            return;
        }
        this._lastFrameAt = performance.now();
        const step = (now) => this._tick(now);
        this._rafId = requestAnimationFrame(step);
    }

    _getTopEdge ()
    {
        if (!this.headerEl)
        {
            return 0;
        }
        const rect = this.headerEl.getBoundingClientRect();
        return Math.max(0, rect.bottom);
    }

    _createCardElement (src)
    {
        const card = document.createElement('div');
        card.className = 'tori-stream-card';

        const img = document.createElement('img');
        img.className = 'tori-stream-img';
        img.src = src;
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'eager';
        img.draggable = false;

        card.appendChild(img);
        return card;
    }

    _spawnCard (columnEl, items, y, height)
    {
        const src = this._nextRandomImage();
        if (!src)
        {
            return;
        }
        const el = this._createCardElement(src);
        el.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
        columnEl.appendChild(el);
        items.push({ el, y, height });
    }

    _tick (now)
    {
        const dt = Math.min(MAX_DT_SEC, Math.max(0, (now - this._lastFrameAt) / 1000));
        this._lastFrameAt = now;

        const viewportHeight = window.innerHeight || 800;
        const topEdge = this._getTopEdge();
        const delta = STREAM_SPEED_PX_PER_SEC * dt;

        const leftWidth = this.leftCol ? this.leftCol.clientWidth : 0;
        const rightWidth = this.rightCol ? this.rightCol.clientWidth : 0;
        const leftCardHeight = Math.round(leftWidth * CARD_ASPECT_RATIO);
        const rightCardHeight = Math.round(rightWidth * CARD_ASPECT_RATIO);

        // 1) Advance LEFT stream (moving UP)
        for (let i = this.leftItems.length - 1; i >= 0; i -= 1)
        {
            const item = this.leftItems[i];
            if (leftCardHeight > 0)
            {
                item.height = leftCardHeight;
            }
            item.y -= delta;

            if (item.y + item.height < -24)
            {
                item.el.remove();
                this.leftItems.splice(i, 1);
            }
            else
            {
                item.el.style.transform = `translate3d(0, ${item.y.toFixed(2)}px, 0)`;
            }
        }

        // 2) Advance RIGHT stream (moving DOWN)
        for (let i = this.rightItems.length - 1; i >= 0; i -= 1)
        {
            const item = this.rightItems[i];
            if (rightCardHeight > 0)
            {
                item.height = rightCardHeight;
            }
            item.y += delta;

            if (item.y > viewportHeight + 24)
            {
                item.el.remove();
                this.rightItems.splice(i, 1);
            }
            else
            {
                item.el.style.transform = `translate3d(0, ${item.y.toFixed(2)}px, 0)`;
            }
        }

        // 3) Spawn new cards off-screen while host lobby is active
        if (this.spawning)
        {
            if (leftCardHeight > 0)
            {
                if (this.leftItems.length === 0)
                {
                    this._spawnCard(this.leftCol, this.leftItems, viewportHeight, leftCardHeight);
                }
                else
                {
                    const tail = this.leftItems[this.leftItems.length - 1];
                    const nextY = tail.y + tail.height + CARD_GAP_PX;
                    if (nextY <= viewportHeight)
                    {
                        this._spawnCard(
                            this.leftCol,
                            this.leftItems,
                            Math.max(viewportHeight, nextY),
                            leftCardHeight
                        );
                    }
                }
            }

            if (rightCardHeight > 0)
            {
                if (this.rightItems.length === 0)
                {
                    this._spawnCard(this.rightCol, this.rightItems, topEdge - rightCardHeight, rightCardHeight);
                }
                else
                {
                    const tail = this.rightItems[this.rightItems.length - 1];
                    const nextBottom = tail.y - CARD_GAP_PX;
                    if (nextBottom >= topEdge)
                    {
                        const spawnY = Math.min(topEdge - rightCardHeight, nextBottom - rightCardHeight);
                        this._spawnCard(this.rightCol, this.rightItems, spawnY, rightCardHeight);
                    }
                }
            }
        }

        // 4) Stop animation loop once spawning ended and all cards have left the screen
        if (!this.spawning && this.leftItems.length === 0 && this.rightItems.length === 0)
        {
            this._rafId = null;
            return;
        }

        this._rafId = requestAnimationFrame((ts) => this._tick(ts));
    }
}
