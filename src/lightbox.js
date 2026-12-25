'use strict';

const C = require('./core.js');
const PORT_PADDING = 32;

module.exports = function openLightbox({
    doc, win, root, button, el, images, measured, imageURL, copyBitmap, copyFailure, isDisposed, onClose, warn
}, start) {
    if (isDisposed() || root.querySelector('dialog')) return;
    const controller = new AbortController(), dialogSignal = controller.signal;
    const dialog = el(doc, 'dialog', 'sig-lightbox');
    dialog.setAttribute('aria-label', '图片预览');
    const shell = el(doc, 'div', 'sig-lightbox-shell');
    const top = el(doc, 'div', 'sig-lightbox-top');
    const count = el(doc, 'span', 'sig-counter');
    const percent = el(doc, 'span', 'sig-zoom-value');
    top.append(count, el(doc, 'span', 'sig-spacer'));
    let current = start, scale = 1, fit = true, zoomFrame = 0;
    const port = el(doc, 'div', 'sig-lightbox-port');
    const img = el(doc, 'img', 'sig-lightbox-image');
    const caption = el(doc, 'div', 'sig-lightbox-caption');
    img.draggable = false; img.referrerPolicy = 'no-referrer';
    port.append(img);

    const paint = () => {
        if (isDisposed() || !dialog.open) return;
        const stored = measured(images[current]);
        const imageWidth = img.naturalWidth || stored.width || 800;
        const imageHeight = img.naturalHeight || stored.height || 600;
        if (fit) scale = Math.min(
            Math.max(1, port.clientWidth - PORT_PADDING) / imageWidth,
            Math.max(1, port.clientHeight - PORT_PADDING) / imageHeight);
        scale = C.clamp(scale, .05, 12, 1);
        img.style.width = imageWidth * scale + 'px';
        img.style.height = imageHeight * scale + 'px';
        img.style.marginInline = imageWidth * scale < port.clientWidth - PORT_PADDING ? 'auto' : '0';
        img.style.alignSelf = imageHeight * scale < port.clientHeight - PORT_PADDING ? 'center' : 'flex-start';
        port.classList.toggle('sig-pannable', port.scrollWidth > port.clientWidth || port.scrollHeight > port.clientHeight);
        percent.textContent = Math.round(scale * 100) + '%';
        fitButton.setAttribute('aria-pressed', String(fit));
    };
    const deferPaint = () => { if (!zoomFrame) zoomFrame = win.requestAnimationFrame(() => { zoomFrame = 0; paint(); }); };

    let drag = null;
    const stopDrag = () => {
        if (!drag) return;
        if (port.hasPointerCapture(drag.id)) port.releasePointerCapture(drag.id);
        drag = null;
        port.classList.remove('sig-panning');
    };
    port.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || !port.classList.contains('sig-pannable')) return;
        event.preventDefault();
        port.setPointerCapture(event.pointerId);
        drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
        port.classList.add('sig-panning');
    }, {signal: dialogSignal});
    port.addEventListener('pointermove', event => {
        if (drag?.id !== event.pointerId) return;
        port.scrollBy(drag.x - event.clientX, drag.y - event.clientY);
        drag.x = event.clientX;
        drag.y = event.clientY;
    }, {signal: dialogSignal});
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        port.addEventListener(type, event => {
            if (drag?.id === event.pointerId) stopDrag();
        }, {signal: dialogSignal});
    }

    port.addEventListener('wheel', event => {
        event.preventDefault();
        event.stopPropagation();
        const before = img.getBoundingClientRect();
        if (!event.deltaY || !before.width || !before.height) return;

        // A wheel notch (~100 px) matches the buttons; trackpads take smaller steps.
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? port.clientHeight : 1;
        const steps = C.clamp(-event.deltaY * unit / 100, -1, 1, 0);
        fit = false;
        scale *= 1.25 ** steps;
        paint();

        // Centering and scrollbars can both change. Reproject the old image
        // point, letting native scrolling clamp each axis at the image edges.
        const after = img.getBoundingClientRect();
        const x = (event.clientX - before.left) / before.width;
        const y = (event.clientY - before.top) / before.height;
        port.scrollBy(after.left + x * after.width - event.clientX,
            after.top + y * after.height - event.clientY);
    }, {signal: dialogSignal, passive: false});

    button('缩小', 'minus', () => { fit = false; scale *= .8; paint(); }, top, {signal: dialogSignal});
    top.append(percent);
    button('放大', 'add', () => { fit = false; scale *= 1.25; paint(); }, top, {signal: dialogSignal});
    const fitButton = button('适应窗口', 'fit', () => { fit = true; paint(); }, top, {signal: dialogSignal});
    button('100%', '', () => { fit = false; scale = 1; paint(); }, top, {signal: dialogSignal, text: true});
    // Copy feedback belongs inside the dialog: a modal makes the toolbar
    // status element behind it unreachable and invisible.
    const copyNote = el(doc, 'span', 'sig-copy-note');
    copyNote.setAttribute('role', 'status'); copyNote.setAttribute('aria-live', 'polite');
    top.append(copyNote);
    let copyTimer = 0, copying = false;
    const say = (text, failed) => {
        clearTimeout(copyTimer);
        copyNote.classList.toggle('sig-error', !!failed);
        copyNote.textContent = text;
        if (!failed) copyTimer = setTimeout(() => { copyNote.textContent = ''; }, 2500);
    };
    // Copying does not disable the button: a disabled element loses focus and
    // the arrow keys would stop reaching the dialog. Re-entry is blocked instead.
    const copyImage = async () => {
        if (copying) return;
        copying = true;
        say('正在复制…');
        try {
            await copyBitmap(images[current]);
            say('已复制图片');
        } catch (error) { say(copyFailure(win, error), true); }
        finally { copying = false; }
    };
    button('复制图片', 'copy', () => { copyImage(); }, top, {signal: dialogSignal});
    const close = button('关闭预览', 'close', () => dialog.close(), top, {signal: dialogSignal});
    const nav = el(doc, 'div', 'sig-lightbox-nav');
    const show = () => {
        stopDrag();
        const image = images[current];
        count.textContent = `${current + 1} / ${images.length}`;
        caption.textContent = image.alt;
        caption.hidden = !image.alt;
        img.alt = image.alt || image.name || `图片 ${current + 1}`;
        img.src = imageURL(image.src);
        fit = true;
        port.scrollTop = port.scrollLeft = 0;
        deferPaint();
    };
    const advance = offset => { current = (current + offset + images.length) % images.length; show(); };
    button('上一张', 'prev', () => advance(-1), nav, {signal: dialogSignal});
    button('下一张', 'next', () => advance(1), nav, {signal: dialogSignal});
    nav.hidden = images.length < 2;
    shell.append(top, port, caption, nav);
    dialog.append(shell);
    root.append(dialog);
    img.addEventListener('load', deferPaint, {signal: dialogSignal});
    dialog.addEventListener('keydown', event => {
        event.stopPropagation();
        if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
            event.preventDefault();
            advance(event.key === 'ArrowRight' ? 1 : -1);
        }
    }, {signal: dialogSignal});
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); }, {signal: dialogSignal});
    const observer = win.ResizeObserver ? new win.ResizeObserver(deferPaint) : null;
    observer?.observe(port);
    if (!observer) win.addEventListener('resize', deferPaint, {signal: dialogSignal});
    dialog.addEventListener('close', () => {
        controller.abort();
        observer?.disconnect();
        win.cancelAnimationFrame(zoomFrame);
        clearTimeout(copyTimer);
        dialog.remove();
        if (!isDisposed()) onClose(current);
    }, {once: true});
    try {
        dialog.showModal(); show(); close.focus();
    } catch (error) {
        controller.abort(); observer?.disconnect(); dialog.remove(); warn(error);
    }
};
