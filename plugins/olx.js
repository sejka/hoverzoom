var hoverZoomPlugins = hoverZoomPlugins || [];
hoverZoomPlugins.push({
    name:'OLX',
    version:'0.1',

    // listing url -> promise of its photos; shared by the thumbnail and title links of a card
    // and by all runs of prepareImgLinks
    listingCache:new Map(),

    // Hovering a listing card (search results, promoted cards, "similar listings") shows all the photos of the
    // listing in full size. A card only has one small, cropped thumbnail:
    //   https://ireland.apollo.olxcdn.com:443/v1/files/<id>/image;s=216x152;q=50
    // so the listing page is loaded on hover to get the photo list. Without the ";s=...;q=..." options
    // the same url gives the original image.
    prepareImgLinks:function (callback) {
        const plugin = this;
        const res = [];
        const photoRegex = /^((?:https?:)?\/\/[^\/]*olxcdn\.com(?::\d+)?\/v1\/files\/([^\/;?]+)\/image)(?:[;?].*)?$/i;

        // photo url -> {base, id}, or null when it is not an OLX photo
        function parsePhoto(url) {
            const match = typeof url === 'string' ? url.trim().match(photoRegex) : null;
            if (!match) return null;
            const base = match[1].indexOf('//') === 0 ? location.protocol + match[1] : match[1];
            return { base: base, id: match[2] };
        }

        // listing url without query string ("?search_reason=..." only changes the cache key)
        function listingUrl(href) {
            try {
                const url = new URL(href, location.href);
                return url.origin + url.pathname;
            } catch (e) {
                return null;
            }
        }

        // keeps the first occurrence of each photo
        function uniquePhotos(urls) {
            const seen = new Set();
            const photos = [];
            urls.forEach(function (url) {
                const photo = parsePhoto(url);
                if (photo && !seen.has(photo.id)) {
                    seen.add(photo.id);
                    photos.push(photo);
                }
            });
            return photos;
        }

        // The listing page embeds its state as a JSON document serialized as a JS string literal:
        //   window.__PRERENDERED_STATE__= "{\"ad\":{\"ad\":{\"photos\":[\"https://...olxcdn.com:443/v1/files/<id>/image;s=864x1968\", ...
        function photosFromState(html) {
            const match = html.match(/__PRERENDERED_STATE__\s*=\s*("(?:[^"\\]|\\.)*")/);
            if (!match) return [];
            try {
                const state = JSON.parse(JSON.parse(match[1]));
                return uniquePhotos(state.ad.ad.photos);
            } catch (e) {
                return [];
            }
        }

        // fallback: images of the listing's gallery
        function photosFromDocument(html) {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const urls = [];
            doc.querySelectorAll('[data-cy="adPhotos-swiperSlide"] img').forEach(function (img) {
                urls.push(img.getAttribute('src') || img.getAttribute('data-src'));
            });
            return uniquePhotos(urls);
        }

        // The card's own thumbnail has to be one of the photos found, otherwise
        // something else was picked up (markup changed) and the result is not trusted.
        function extractPhotos(html, thumbId) {
            const isTrusted = function (photos) {
                return photos.length > 0 && photos.some(function (photo) { return photo.id === thumbId; });
            };
            let photos = photosFromState(html);
            if (!isTrusted(photos)) photos = photosFromDocument(html);
            return isTrusted(photos) ? photos : [];
        }

        function getListingPhotos(url, thumb) {
            if (!plugin.listingCache.has(url)) {
                plugin.listingCache.set(url, new Promise(function (resolve) {
                    chrome.runtime.sendMessage({action:'ajaxGet', url:url}, function (response) {
                        if (response == null) {
                            plugin.listingCache.delete(url); // allow another try on the next hover
                            resolve([]);
                        } else {
                            resolve(extractPhotos(response, thumb.id));
                        }
                    });
                }));
            }
            return plugin.listingCache.get(url);
        }

        // urls of a photo, tried in order: the original image and a reduced copy (";s=1200x0" is what OLX uses for its og:image)
        function candidates(photo) {
            const reduced = photo.base + ';s=1200x0';
            return options.showHighRes ? [photo.base, reduced] : [reduced, photo.base];
        }

        function prepareCard(link, thumbImg) {
            const thumb = parsePhoto(thumbImg.getAttribute('src'));
            const url = listingUrl(link[0].href);
            if (!thumb || !url) return;
            let timer = null;

            function showPhotos(photos) {
                link.off('.hzOlx');
                link.data().hoverZoomCaption = thumbImg.getAttribute('alt') || link.attr('aria-label') || '';
                hoverZoom.prepareLink(link, photos.map(candidates));
            }

            link.on('mouseenter.hzOlx', function () {
                clearTimeout(timer);
                if (!options.extensionEnabled) return;
                // the photo list of a listing costs a request: skip it when albums are disabled
                if (!options.enableGalleries) {
                    showPhotos([thumb]);
                    return;
                }
                // same delay as the viewer: cards the mouse only passes over cost no request
                timer = setTimeout(function () {
                    // the card's own photo if the listing could not be read
                    getListingPhotos(url, thumb).then(function (photos) { showPhotos(photos.length ? photos : [thumb]); });
                }, options.displayDelay);
            }).on('mouseleave.hzOlx', function () {
                clearTimeout(timer);
            });
        }

        // Thumbnail links of the cards. The links are prepared on hover (hoverZoom.prepareLink),
        // as the photo list of a listing is not on the card
        $('a[href*="/d/oferta/"]:not(.hoverZoomMouseover)').each(function () {
            const link = $(this);
            const thumbImg = link.find('img[src*="olxcdn.com"]')[0];
            if (!thumbImg) return;
            link.addClass('hoverZoomMouseover');
            prepareCard(link, thumbImg);
        });

        callback($(res), this.name);
    }
});
