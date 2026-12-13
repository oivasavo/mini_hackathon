export const QUIPLASH_SPRITESHEET = 'assets/quiplash_sprites.png';

export const QUIPLASH_CHARACTERS = [
    { id: 'cyan',   row: 0, color: '#00b4ec' },
    { id: 'purple', row: 1, color: '#7b5cff' },
    { id: 'blue',   row: 2, color: '#3b78e7' },
    { id: 'green',  row: 3, color: '#45b359' },
    { id: 'yellow', row: 4, color: '#bfa91c' },
    { id: 'orange', row: 5, color: '#db822b' },
    { id: 'red',    row: 6, color: '#e64949' },
    { id: 'pink',   row: 7, color: '#cf53db' }
];

const CHAR_BY_ID = new Map(QUIPLASH_CHARACTERS.map((c) => [c.id, c]));

export function getCharacter (characterId)
{
    return CHAR_BY_ID.get(characterId) || QUIPLASH_CHARACTERS[0];
}

export function getCharacterColor (characterId)
{
    return getCharacter(characterId).color;
}

/**
 * Picks a random available character not yet used by existing players.
 * If all 8 are in use, picks randomly among the least-used characters.
 */
export function pickCharacterForPlayer (existingPlayers = [])
{
    const counts = new Map(QUIPLASH_CHARACTERS.map((c) => [c.id, 0]));
    for (const p of existingPlayers)
    {
        if (p && p.characterId && counts.has(p.characterId))
        {
            counts.set(p.characterId, counts.get(p.characterId) + 1);
        }
    }

    let minCount = Infinity;
    for (const count of counts.values())
    {
        if (count < minCount) minCount = count;
    }

    const candidates = QUIPLASH_CHARACTERS.filter((c) => counts.get(c.id) === minCount);
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    return chosen.id;
}

/**
 * Returns HTML string for an animated Quiplash character avatar.
 *
 * @param {string} characterId
 * @param {object} [opts]
 * @param {'idle'|'happy'|'sad'} [opts.mood='idle']
 * @param {'xs'|'sm'|'md'|'lg'|'xl'} [opts.size='md']
 * @param {boolean} [opts.popIn=false]
 */
export function renderQuiplashAvatarHtml (characterId, opts = {})
{
    const char = getCharacter(characterId);
    const mood = opts.mood || 'idle';
    const size = opts.size || 'md';
    const delayMs = -(char.row * 270);
    const popClass = opts.popIn ? ' qp-pop' : '';

    return `<span class="qp-char qp-char--${size} qp-mood-${mood}${popClass}" style="--qp-row: ${char.row}; --qp-delay: ${delayMs}ms;" aria-hidden="true"><span class="qp-sprite" style="background-image: url('${QUIPLASH_SPRITESHEET}');"></span></span>`;
}

export function createQuiplashAvatarElement (characterId, opts = {})
{
    const char = getCharacter(characterId);
    const mood = opts.mood || 'idle';
    const size = opts.size || 'md';
    const delayMs = -(char.row * 270);

    const wrap = document.createElement('span');
    wrap.className = `qp-char qp-char--${size} qp-mood-${mood}${opts.popIn ? ' qp-pop' : ''}`;
    wrap.style.setProperty('--qp-row', String(char.row));
    wrap.style.setProperty('--qp-delay', `${delayMs}ms`);
    wrap.setAttribute('aria-hidden', 'true');

    const sprite = document.createElement('span');
    sprite.className = 'qp-sprite';
    sprite.style.backgroundImage = `url('${QUIPLASH_SPRITESHEET}')`;

    wrap.appendChild(sprite);
    return wrap;
}
