export function setListingImage (imageElement, wrapperElement, src)
{
    const hideImage = () =>
    {
        imageElement.classList.add('is-hidden');
        if (wrapperElement)
        {
            wrapperElement.classList.add('is-hidden');
        }
    };

    if (!src)
    {
        imageElement.dataset.requestedListingImage = '';
        imageElement.removeAttribute('src');
        hideImage();
        return;
    }

    const currentSrc = imageElement.getAttribute('src');
    if (currentSrc === src)
    {
        imageElement.dataset.requestedListingImage = src;
        imageElement.classList.remove('is-hidden');
        if (wrapperElement)
        {
            wrapperElement.classList.remove('is-hidden');
        }
        return;
    }

    imageElement.dataset.requestedListingImage = src;
    imageElement.removeAttribute('src');
    hideImage();

    const preload = new Image();
    preload.onload = async () =>
    {
        if (imageElement.dataset.requestedListingImage !== src)
        {
            return;
        }

        imageElement.src = src;
        if (typeof imageElement.decode === 'function')
        {
            try
            {
                await imageElement.decode();
            }
            catch
            {
                // The browser can still display the image even if decode() is unsupported or interrupted.
            }
        }

        if (imageElement.dataset.requestedListingImage === src)
        {
            imageElement.classList.remove('is-hidden');
            if (wrapperElement)
            {
                wrapperElement.classList.remove('is-hidden');
            }
        }
    };
    preload.onerror = () =>
    {
        if (imageElement.dataset.requestedListingImage === src)
        {
            hideImage();
        }
    };
    preload.src = src;
}
