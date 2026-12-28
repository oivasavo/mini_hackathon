import QRCode from 'qrcode';

const ROOM_PARAM = 'room';

export function buildRoomJoinUrl (roomCode)
{
    const url = new URL(window.location.href);
    url.hash = '';
    url.search = '';
    if (roomCode)
    {
        url.searchParams.set(ROOM_PARAM, String(roomCode));
    }
    return url.toString();
}

export function parseRoomCodeFromUrl ()
{
    try
    {
        const params = new URLSearchParams(window.location.search);
        const raw = (params.get(ROOM_PARAM) || '').trim();
        return /^\d{3}$/.test(raw) ? raw : null;
    }
    catch (_)
    {
        return null;
    }
}

export function clearRoomCodeFromUrl ()
{
    try
    {
        const url = new URL(window.location.href);
        if (!url.searchParams.has(ROOM_PARAM))
        {
            return;
        }
        url.searchParams.delete(ROOM_PARAM);
        const cleanSearch = url.searchParams.toString();
        const nextUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`;
        window.history.replaceState(null, '', nextUrl);
    }
    catch (_)
    {
        // Ignore history API restrictions
    }
}

export function isLocalhostOrigin ()
{
    const host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export async function renderRoomQrSvg (roomCode)
{
    const joinUrl = buildRoomJoinUrl(roomCode);
    const svg = await QRCode.toString(joinUrl, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: {
            dark: '#1f2429',
            light: '#ffffff'
        }
    });
    return { svg, joinUrl };
}
