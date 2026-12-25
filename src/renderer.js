'use strict';

const C = require('./core.js');
const Icons = require('./icons.js');
const Styles = require('./styles.js');

const createEditor = require('./editor.js');
const showPreview = require('./lightbox.js');

const el = (doc, tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
};
// The kernel serves workspace assets from the site root; other sources pass through.
const imageURL = src => src.startsWith('assets/') ? '/' + src : src;
const message = error => error?.message || String(error);
// Same rule as plugin-side isReadonly(): publish/readonly mode, or a non-editable editor.
const readonly = element => !!(window.siyuan?.config?.readonly || window.siyuan?.isPublish ||
    element.closest('.protyle-wysiwyg')?.getAttribute('contenteditable') === 'false');

function icon(doc, name) {
    const node = el(doc, 'span', 'sig-glyph');
    node.innerHTML = Icons[name] || Icons.focus;
    return node;
}

// File-picker filter; more permissive than plugin-side validFile().
const isImageFile = file => /^image\//i.test(file.type) ||
    /\.(png|jpe?g|gif|webp|avif|bmp|svg|tiff?|heic|heif)$/i.test(file.name);

// Chromium accepts only image/png on the clipboard write path, so other formats
// are re-encoded. Decoding via a blob URL keeps the canvas same-origin (no
// tainting) and also covers SVG sources.
async function clipboardImage(win, doc, url) {
    const response = await win.fetch(url);
    if (!response.ok) throw new Error(`图片读取失败（HTTP ${response.status}）`);
    const blob = await response.blob();
    if (blob.type === 'image/png') return blob;
    const objectURL = win.URL.createObjectURL(blob);
    try {
        const img = new win.Image();
        img.src = objectURL;
        await img.decode();
        const canvas = doc.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        return await new Promise((resolve, reject) => canvas.toBlob(
            png => png ? resolve(png) : reject(new Error('图片无法转换为 PNG')), 'image/png'));
    } finally { win.URL.revokeObjectURL(objectURL); }
}
// Verified failure shapes: a cross-origin fetch without CORS rejects with a
// TypeError, an undecodable image with DOMException "EncodingError", a refused
// clipboard write with DOMException "NotAllowedError". The browser's own text
// for those is not a next step, so each case gets one.
const copyFailure = (win, error) => {
    if (error instanceof win.TypeError) return '无法读取图片数据；跨域链接的图片请先下载到 assets 再复制。';
    if (error?.name === 'EncodingError') return '图片无法解码，可能已损坏。';
    if (error instanceof win.DOMException) return '剪贴板写入被拒绝；请确认窗口在前台，并允许剪贴板权限。';
    return message(error);
};

module.exports = function renderGallery(plugin, {element, content, setContent}) {
    const doc = element.ownerDocument, win = doc.defaultView;
    const id = element.closest('[data-type="NodeCustomBlock"]')?.getAttribute('data-node-id') || '';
    // Prefixing classes cannot isolate generic editor/theme rules such as
    // svg { fill: currentColor } or important image declarations.
    const host = el(doc, 'div', 'sig-gallery-host');
    host.contentEditable = 'false';
    host.setAttribute('data-inline-gallery', '');
    const shadow = host.attachShadow({mode: 'open'});
    const style = el(doc, 'style');
    style.textContent = Styles;
    shadow.append(style);
    element.append(host);

    let model;
    try {
        model = C.parse(content);
    } catch (error) {
        const fallback = el(doc, 'div', 'sig-gallery sig-invalid');
        fallback.append(el(doc, 'p', '', message(error)), el(doc, 'pre', '', content));
        shadow.append(fallback);
        return;
    }

    const state = plugin.ui.get(id) || {scroll: 0, activeId: null, editing: false, editingTab: 'images', dimensions: new Map()};
    plugin.ui.set(id, state);
    state.dimensions ||= new Map();
    state.editingTab ||= 'images';
    let displayMode = readonly(element) ? (state.readMode || model.layout) : model.layout;

    let disposed = false, saving = false, frame = 0, noticeTimer = 0, stageEvents = new AbortController(), restoreRow = true;
    let saveFinished = Promise.resolve(), releaseSave = null;
    // One writer at a time: the save lock serializes commit()/recover() against
    // each other so neither merges with an earlier images snapshot.
    const lockSave = () => { saving = true; saveFinished = new Promise(resolve => { releaseSave = resolve; }); busy(); };
    const unlockSave = () => { saving = false; releaseSave?.(); releaseSave = null; if (!disposed) busy(); };
    const events = new AbortController(), signal = events.signal;

    const root = el(doc, 'section', 'sig-gallery');
    root.tabIndex = 0; root.contentEditable = 'false'; root.setAttribute('aria-label', '图片画廊');
    const toolbar = el(doc, 'div', 'sig-toolbar');
    const modes = el(doc, 'div', 'sig-modes');
    modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', '显示方式');
    const writable = () => !disposed && !!id && !readonly(element) && !plugin.stopped;
    const mutable = [];

    const button = (label, glyph, handler, parent = toolbar, options = {}) => {
        const b = el(doc, 'button', options.text ? 'sig-button' : 'sig-button sig-icon', options.text ? label : undefined);
        b.type = 'button';
        b.setAttribute('aria-label', label);
        b.title = label;
        if (glyph) b.prepend(icon(doc, glyph));
        b.addEventListener('click', handler, {signal: options.signal || signal});
        parent.append(b);
        return b;
    };

    const status = el(doc, 'div', 'sig-status');
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.hidden = true;
    const warn = error => {
        if (disposed) return;
        clearTimeout(noticeTimer);
        status.classList.add('sig-error');
        status.textContent = message(error);
        status.hidden = false;
    };
    const notice = text => {
        if (disposed) return;
        status.classList.remove('sig-error');
        status.textContent = text;
        status.hidden = false;
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => { if (!disposed) { status.textContent = ''; status.hidden = true; } }, 3500);
    };

    const stage = el(doc, 'div', 'sig-stage');
    const panel = el(doc, 'div', 'sig-panel');
    // One rAF-coalesced layout pass: hidden galleries report width 0 and skip.
    const schedule = () => { if (!disposed && !frame) frame = win.requestAnimationFrame(() => { frame = 0; layout(); }); };
    const picker = el(doc, 'input', 'sig-hidden');
    picker.type = 'file'; picker.multiple = true; picker.accept = 'image/*';
    picker.addEventListener('change', () => {
        const files = Array.from(picker.files || []).filter(isImageFile);
        picker.value = '';
        if (files.length && writable()) plugin.importImages(id, {files, refs: []});
    }, {signal});

    const selectedIndex = () => {
        const index = model.images.findIndex(x => x.id === state.activeId);
        return index < 0 ? 0 : index;
    };
    const selected = () => model.images[selectedIndex()];
    const measured = image => ({...image, ...state.dimensions.get(image.src)});
    const reduced = () => win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const commit = async (patch, {duringImport = false, accepted} = {}) => {
        if (!writable() || saving || (!duringImport && plugin.jobs.has(id))) return false;
        lockSave();
        try {
            const nextModel = C.normalize({...model, ...patch});
            await plugin.protect(id, nextModel.images);
            if (!writable()) return false;
            if (!setContent(C.serialize(nextModel))) throw new Error('当前画廊无法写入，请检查只读状态后重试。');
            model = nextModel;
            accepted?.();
            return true;
        } catch (error) { warn(error); return false; }
        finally { unlockSave(); }
    };

    const setMode = async mode => {
        if (mode === displayMode || saving) return;
        const prior = displayMode;
        if (prior === 'row') state.scroll = stage.scrollLeft;
        displayMode = mode; restoreRow = true;
        renderStage(); sync();
        if (!writable()) { state.readMode = mode; return; }
        // The optimistic re-render above is rolled back when the save fails.
        if (!await commit({layout: mode}, {duringImport: true}) && !disposed) {
            displayMode = prior; restoreRow = true;
            renderStage(); sync();
        }
    };

    // Main-image view is listed (and used) first, matching the default layout.
    const focusButton = button('主图', 'focus', () => setMode('focus'), modes);
    const rowButton = button('横排', 'row', () => setMode('row'), modes);
    const gridButton = button('网格', 'grid', () => setMode('grid'), modes);
    toolbar.append(modes);

    const move = offset => {
        if (!model.images.length || stage.hidden || displayMode === 'grid') return;
        if (displayMode === 'row') {
            stage.scrollBy({left: stage.clientWidth * .8 * offset, behavior: reduced() ? 'auto' : 'smooth'});
            return;
        }
        const nextIndex = Math.max(0, Math.min(model.images.length - 1, selectedIndex() + offset));
        state.activeId = model.images[nextIndex].id;
        renderStage(); sync();
    };
    const prev = button('上一张', 'prev', () => move(-1));
    const counter = el(doc, 'span', 'sig-counter');
    const next = button('下一张', 'next', () => move(1));
    toolbar.insertBefore(counter, next);
    toolbar.append(el(doc, 'span', 'sig-spacer'));
    const working = el(doc, 'span', 'sig-working');
    working.setAttribute('role', 'status'); working.setAttribute('aria-label', '正在保存图片'); working.title = '正在保存图片';
    working.append(icon(doc, 'spinner'));
    toolbar.append(working);
    // A replacement might have been superseded or removed while its upload was pending.
    // Never overwrite a different asset just because it inherited the same photo ID.
    function pendingEntries(stale, only) {
        return Object.entries(plugin.pending).filter(([key, batch]) => {
            if (batch.blockId !== id || (only && key !== only)) return false;
            const target = batch.replace;
            const changed = !!target && !model.images.some(image => image.id === target.id &&
                (image.src === target.src || image.src === batch.images[0].src));
            return changed === stale;
        });
    }
    const recovery = button('恢复待插入图片', 'recover', () => recover().catch(warn));
    const conflict = el(doc, 'div', 'sig-undo');
    conflict.append(el(doc, 'span', '', '原图已移除或更改，未替换'));
    mutable.push(button('追加为新图片', 'add', () => recover(null, true).catch(warn), conflict, {text: true}));
    mutable.push(button('忽略待替换图片', 'close', async () => {
        for (const [key] of pendingEntries(true)) delete plugin.pending[key];
        try { await plugin.persistPending(); } catch (error) { warn(error); }
        plugin.refreshBusy(id);
    }, conflict));

    const addOptions = el(doc, 'div', 'sig-add-options');
    addOptions.hidden = true;
    addOptions.setAttribute('role', 'group');
    addOptions.setAttribute('aria-label', '添加方式');
    let addMenuTrigger = null, emptyAdd = null;
    const uploadFiles = button('上传图片文件', 'folder', () => {
        closeAddMenu({restoreFocus: true});
        picker.click();
    }, addOptions, {text: true});
    button('添加图片链接', 'link', () => {
        const trigger = addMenuTrigger;
        closeAddMenu();
        openLinkPanel(trigger);
    }, addOptions, {text: true});

    // One menu serves both the toolbar and the empty-gallery shortcut.
    function addTrigger(parent, scope = signal) {
        const group = el(doc, 'div', 'sig-add-group');
        parent.append(group);
        const trigger = button('添加图片', 'add', () => {
            if (addMenuTrigger === trigger) { closeAddMenu(); return; }
            closeAddMenu();
            addMenuTrigger = trigger;
            group.append(addOptions);
            addOptions.hidden = false;
            trigger.setAttribute('aria-expanded', 'true');
            uploadFiles.focus({preventScroll: true});
        }, group, {signal: scope});
        trigger.setAttribute('aria-expanded', 'false');
        return trigger;
    }
    function closeAddMenu({restoreFocus = false} = {}) {
        if (!addMenuTrigger) return;
        const trigger = addMenuTrigger;
        addMenuTrigger = null;
        addOptions.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus) trigger.focus({preventScroll: true});
    }
    doc.addEventListener('pointerdown', event => {
        if (addMenuTrigger && !event.composedPath().includes(addMenuTrigger.parentElement)) closeAddMenu();
    }, {signal, capture: true});

    const add = addTrigger(toolbar);
    mutable.push(add);
    const edit = button('编辑', 'edit', () => setEditing(!state.editing));
    mutable.push(edit);

    function sync() {
        if (disposed) return;
        rowButton.setAttribute('aria-pressed', String(displayMode === 'row'));
        focusButton.setAttribute('aria-pressed', String(displayMode === 'focus'));
        gridButton.setAttribute('aria-pressed', String(displayMode === 'grid'));
        rowButton.disabled = focusButton.disabled = gridButton.disabled = saving;
        const count = model.images.length, index = selectedIndex();
        counter.hidden = stage.hidden || displayMode !== 'focus' || !count;
        counter.textContent = count ? `${index + 1} / ${count}` : '';
        if (stage.hidden || displayMode === 'grid') {
            prev.hidden = next.hidden = true;
        } else if (displayMode === 'row') {
            const max = Math.max(0, stage.scrollWidth - stage.clientWidth);
            prev.hidden = next.hidden = max < 2;
            prev.disabled = stage.scrollLeft < 2;
            next.disabled = stage.scrollLeft >= max - 2;
        } else {
            prev.hidden = next.hidden = count < 2;
            prev.disabled = index === 0;
            next.disabled = index >= count - 1;
        }
    }

    const importStatus = el(doc, 'div', 'sig-import-status');
    importStatus.setAttribute('role', 'status');
    function syncImport() {
        const job = plugin.jobs.get(id);
        const failures = plugin.failures.get(id);
        importStatus.hidden = !writable() || (!job && !failures?.length);
        importStatus.replaceChildren();
        if (importStatus.hidden) return;
        if (job) {
            const progress = el(doc, 'progress');
            progress.max = job.total; progress.value = job.done;
            importStatus.append(`正在处理图片 ${job.done} / ${job.total} `, progress);
            return;
        }
        const details = el(doc, 'details');
        details.append(el(doc, 'summary', '', `上次导入有 ${failures.length} 张失败`));
        for (const failure of failures) details.append(el(doc, 'div', '', `${failure.label}：${failure.error}`));
        importStatus.append(details);
        button('重试失败项', 'recover', () => plugin.retryFailed(id), importStatus, {text: true}).disabled = saving;
        button('忽略失败项', 'close', () => { plugin.failures.delete(id); plugin.refreshBusy(id); }, importStatus);
    }

    function busy() {
        if (disposed) return;
        const active = plugin.jobs.has(id) || saving;
        root.setAttribute('aria-busy', String(active));
        working.hidden = !active;
        for (const control of mutable) control.disabled = active || !writable() || control.dataset.edge === 'true';
        add.parentElement.hidden = !writable();
        if (emptyAdd) emptyAdd.disabled = add.disabled;
        if (add.disabled) closeAddMenu();
        syncImport();
        syncLinkPanel();
        syncEditMode();
        recovery.hidden = !writable() || !pendingEntries(false).length;
        conflict.hidden = !writable() || !pendingEntries(true).length;
        recovery.disabled = active || !writable();
        sync();
    }

    // ── Editing panel: an explicit edit mode with two tabs ──────────────────
    // Edit mode replaces the gallery instead of stacking on top of it. The
    // "display" tab keeps the gallery visible, because size and gap changes
    // need live feedback; the "images" tab hides it, because reordering and
    // captions do not.
    const editHead = el(doc, 'div', 'sig-edit-head');
    editHead.append(el(doc, 'span', 'sig-edit-title', `编辑图片画廊 · ${model.images.length} 张`));
    editHead.append(el(doc, 'span', 'sig-spacer'));
    const finish = button('完成', 'done', () => setEditing(false), editHead, {text: true});
    mutable.push(finish);

    const tabs = el(doc, 'div', 'sig-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '编辑分区');
    const imagesView = el(doc, 'div', 'sig-edit-view');
    const displayView = el(doc, 'div', 'sig-edit-view');
    let imagesTab = null, displayTab = null;
    const selectTab = name => {
        state.editingTab = name === 'display' ? 'display' : 'images';
        if (imagesTab) imagesTab.setAttribute('aria-selected', String(state.editingTab === 'images'));
        if (displayTab) displayTab.setAttribute('aria-selected', String(state.editingTab === 'display'));
        imagesView.hidden = state.editingTab !== 'images';
        displayView.hidden = state.editingTab !== 'display';
        syncEditMode();
        if (panel.isConnected && !panel.hidden && !imagesView.hidden) editor.locate();
        sync(); schedule();
    };
    const tab = (label, name) => {
        const node = el(doc, 'button', 'sig-tab', label);
        node.type = 'button';
        node.setAttribute('role', 'tab');
        node.addEventListener('click', () => selectTab(name), {signal});
        tabs.append(node);
        return node;
    };
    imagesTab = tab('图片', 'images');
    displayTab = tab('显示', 'display');
    panel.append(editHead, tabs, imagesView, displayView);

    function syncEditMode() {
        if (disposed) return;
        const editing = state.editing && writable();
        panel.hidden = !editing;
        // The gallery doubles as the live preview while tuning size and gap.
        stage.hidden = editing && state.editingTab !== 'display';
        edit.hidden = !writable() || editing;
    }
    function setEditing(value) {
        closeAddMenu();
        closeLinkPanel();
        state.editing = value;
        syncEditMode();
        if (value && !imagesView.hidden) editor.locate();
        sync(); schedule();
        if (disposed) return;
        (value ? finish : edit).focus({preventScroll: true});
    }

    const settings = el(doc, 'div', 'sig-settings');
    const sizeLabel = el(doc, 'label', 'sig-field', '图片大小');
    const size = el(doc, 'input', 'sig-range');
    const sizeValue = el(doc, 'span', 'sig-size-value', Math.round(model.size * 100) + '%');
    size.type = 'range'; size.min = '.6'; size.max = '1.5'; size.step = '.05'; size.value = model.size;
    size.setAttribute('aria-label', '图片大小');
    const previewSize = () => { sizeValue.textContent = Math.round(Number(size.value) * 100) + '%'; schedule(); };
    size.addEventListener('input', previewSize, {signal});
    size.addEventListener('change', async () => {
        if (!await commit({size: Number(size.value)})) { size.value = model.size; previewSize(); }
    }, {signal});
    sizeLabel.append(size, sizeValue);
    settings.append(sizeLabel);
    mutable.push(size);

    const gapLabel = el(doc, 'label', 'sig-field', '间距');
    const gap = el(doc, 'input', 'sig-number');
    gap.type = 'number'; gap.min = 0; gap.max = 32; gap.value = model.gap;
    gap.setAttribute('aria-label', '图片间距');
    gap.addEventListener('input', schedule, {signal});
    gap.addEventListener('change', async () => {
        gap.value = C.clamp(gap.valueAsNumber, 0, 32, model.gap);
        if (!await commit({gap: Number(gap.value)})) { gap.value = model.gap; schedule(); }
    }, {signal});
    gapLabel.append(gap);
    settings.append(gapLabel);
    mutable.push(gap);

    const captionLabel = el(doc, 'label', 'sig-field', '显示说明');
    const captions = el(doc, 'input');
    captions.type = 'checkbox'; captions.checked = model.captions;
    captions.addEventListener('change', async () => {
        if (!await commit({captions: captions.checked})) captions.checked = model.captions;
    }, {signal});
    captionLabel.append(captions);
    settings.append(captionLabel);
    mutable.push(captions);
    displayView.append(settings);

    const listSection = el(doc, 'section', 'sig-edit-section');
    imagesView.append(listSection);

    // ── Link import: recognize first, make changes only after confirmation ───
    const linkPanel = el(doc, 'section', 'sig-link-panel');
    const linkHead = el(doc, 'div', 'sig-link-head');
    const linkTitle = el(doc, 'h3');
    linkHead.append(linkTitle, el(doc, 'span', 'sig-spacer'));
    button('关闭链接面板', 'close', () => closeLinkPanel({restoreFocus: true}), linkHead);
    const links = el(doc, 'textarea', 'sig-links');
    links.value = state.linkDraft || '';
    links.spellcheck = false;
    links.setAttribute('aria-label', '图片链接');
    links.placeholder = '粘贴网络图片链接，或思源已有图片的路径（assets/...）';
    const linkHelp = el(doc, 'p', 'sig-link-note', '可一次粘贴多条，也支持图片 Markdown。');
    const linkSummary = el(doc, 'div', 'sig-link-summary');
    linkSummary.setAttribute('aria-live', 'polite');
    const linkTotal = el(doc, 'h4');
    const linkCounts = el(doc, 'ul');
    linkSummary.append(linkTotal, linkCounts);
    const linkWarning = el(doc, 'p', 'sig-link-warning');
    linkWarning.setAttribute('role', 'status');
    const remoteChoice = el(doc, 'label', 'sig-field');
    const keepExternal = el(doc, 'input');
    keepExternal.type = 'checkbox';
    remoteChoice.append(keepExternal, '保留外链');
    linkSummary.append(remoteChoice);
    keepExternal.addEventListener('change', () => {
        state.linkMode = keepExternal.checked ? 'keep' : 'download';
        syncLinkPanel();
    }, {signal});
    const linkActions = el(doc, 'div', 'sig-actions sig-link-actions');
    linkPanel.append(linkHead, links, linkHelp, linkSummary, linkWarning, linkActions);

    let recognizedLinks = null, linkReturnFocus = add;
    const recognize = button('识别链接', null, () => {
        recognizedLinks = C.parseImageLinks(links.value, doc.location.origin);
        syncLinkPanel();
        (recognizedLinks.refs.length ? confirmLinks : links).focus({preventScroll: true});
    }, linkActions, {text: true});
    const reviseLinks = button('返回修改', null, () => {
        recognizedLinks = null;
        syncLinkPanel();
        links.focus({preventScroll: true});
    }, linkActions, {text: true});
    const confirmLinks = button('确认添加', null, () => {
        const refs = recognizedLinks.refs;
        const keep = state.linkMode === 'keep';
        links.value = state.linkDraft = '';
        closeLinkPanel();
        root.focus({preventScroll: true});
        plugin.importImages(id, {files: [], refs}, keep);
    }, linkActions, {text: true});
    recognize.classList.add('sig-primary');
    confirmLinks.classList.add('sig-primary');
    links.addEventListener('input', () => {
        state.linkDraft = links.value;
        recognizedLinks = null;
        syncLinkPanel();
    }, {signal});

    function openLinkPanel(returnFocus) {
        state.linkMode = plugin.defaults.keepRemote ? 'keep' : 'download';
        recognizedLinks = null;
        linkReturnFocus = returnFocus;
        syncLinkPanel();
        links.focus({preventScroll: true});
    }
    function closeLinkPanel({restoreFocus = false} = {}) {
        state.linkMode = null;
        recognizedLinks = null;
        syncLinkPanel();
        if (restoreFocus) (linkReturnFocus.isConnected ? linkReturnFocus : add).focus({preventScroll: true});
    }
    function syncLinkPanel() {
        linkPanel.hidden = !state.linkMode || !writable();
        if (linkPanel.hidden) return;

        const active = plugin.jobs.has(id) || saving;
        const refs = recognizedLinks?.refs || [];
        const reviewing = refs.length > 0;
        const keep = state.linkMode === 'keep';
        linkTitle.textContent = '添加图片链接';
        keepExternal.disabled = active;
        keepExternal.checked = keep;
        links.rows = Math.min(4, Math.max(2, links.value.split('\n').length));
        links.readOnly = reviewing;
        links.disabled = active;
        linkHelp.hidden = reviewing;
        linkSummary.hidden = reviseLinks.hidden = confirmLinks.hidden = !reviewing;
        recognize.hidden = reviewing;
        recognize.disabled = active || !links.value.trim();
        reviseLinks.disabled = confirmLinks.disabled = active;
        if (reviewing) {
            const localCount = refs.filter(ref => ref.src.startsWith('assets/')).length;
            const remoteCount = refs.length - localCount;
            remoteChoice.hidden = !remoteCount;
            linkTotal.textContent = `将添加 ${refs.length} 张图片`;
            linkCounts.replaceChildren();
            if (localCount) linkCounts.append(el(doc, 'li', '', `${localCount} 张思源已有图片：直接引用`));
            if (remoteCount) {
                const action = keep ? '保留外链' : '下载到工作空间';
                linkCounts.append(el(doc, 'li', '', `${remoteCount} 张网络图片：${action}`));
            }
            const label = `确认添加 ${refs.length} 张`;
            confirmLinks.textContent = confirmLinks.title = label;
            confirmLinks.setAttribute('aria-label', label);
        }
        const skipped = recognizedLinks?.skippedLines || [];
        linkWarning.hidden = !skipped.length;
        linkWarning.textContent = skipped.length
            ? `第 ${skipped.join('、')} 行未识别${reviewing ? '，不会添加' : '，请检查链接'}。` : '';
    }

    const exportSection = el(doc, 'section', 'sig-edit-section');
    exportSection.append(el(doc, 'h3', '', '导出'));
    const exportActions = el(doc, 'div', 'sig-actions');
    const exportOutput = el(doc, 'div');
    const singleOutput = el(doc, 'div');
    const copyMarkdown = async (images = model.images) => {
        const text = C.markdown(images);
        try {
            await win.navigator.clipboard.writeText(text);
            if (!disposed) notice('已复制 Markdown');
        } catch {
            if (disposed) return;
            const area = el(doc, 'textarea');
            area.readOnly = true; area.value = text;
            area.setAttribute('aria-label', '图片 Markdown');
            const box = el(doc, 'div', 'sig-output');
            box.append(el(doc, 'p', '', '剪贴板不可用，请手动复制下面的内容'), area);
            const output = imagesView.hidden || panel.hidden ? singleOutput : exportOutput;
            button('关闭手动复制', 'close', () => box.remove(), box);
            output.replaceChildren(box);
            area.focus(); area.select();
            if (doc.execCommand?.('copy')) notice('已复制 Markdown');
            else warn(new Error('剪贴板不可用，请手动复制下面的 Markdown。'));
        }
    };
    mutable.push(button('复制为 Markdown', 'copy', () => { copyMarkdown().catch(warn); }, exportActions, {text: true}));
    exportSection.append(exportActions, exportOutput);
    imagesView.append(exportSection);

    const replacement = el(doc, 'input', 'sig-hidden sig-replace');
    replacement.type = 'file'; replacement.accept = 'image/*';
    replacement.addEventListener('change', () => {
        const file = replacement.files[0];
        replacement.value = '';
        const target = model.images.find(x => x.id === replacement.dataset.target);
        if (file && target && writable()) {
            plugin.importImages(id, {files: [file], refs: [], replace: {id: target.id, src: target.src}});
        }
    }, {signal});
    const editor = createEditor({
        doc, root, section: listSection, images: model.images, captions: model.captions, state, signal,
        button, el, icon, imageURL, mutable, writable, commit, copyMarkdown,
        replace(imageId) { replacement.dataset.target = imageId; replacement.click(); },
        async copyImage(image) {
            try {
                await copyBitmap(image);
                notice('已复制图片');
            } catch (error) { warn(copyFailure(win, error)); }
        },
    });
    selectTab(state.editingTab);

    // ── Stage: rendered cards and layout math ────────────────────────────────

    // Every card reserves the same caption slot, so captions never shift an image.
    const photo = (image, index, scope, captionClass = '') => {
        const card = el(doc, 'figure', 'sig-card');
        card.dataset.imageId = image.id;
        const openButton = button(`放大第 ${index + 1} 张图片`, '', () => openLightbox(index), card, {signal: scope});
        openButton.className = 'sig-photo';
        const img = el(doc, 'img');
        img.alt = image.alt || image.name || `图片 ${index + 1}`;
        img.loading = displayMode === 'focus' || index < 4 ? 'eager' : 'lazy';
        img.decoding = 'async'; img.draggable = false; img.referrerPolicy = 'no-referrer';
        img.addEventListener('load', () => {
            state.dimensions.set(image.src, {width: img.naturalWidth, height: img.naturalHeight});
            card.classList.remove('sig-broken');
            schedule();
        }, {signal: scope});
        img.addEventListener('error', () => {
            card.classList.add('sig-broken');
            openButton.title = '图片加载失败';
        }, {signal: scope});
        img.src = imageURL(image.src);
        const expand = el(doc, 'span', 'sig-expand');
        expand.append(icon(doc, 'expand'));
        openButton.append(img, expand);
        card.append(openButton);
        editor.attach(card, index, scope);
        // An empty caption still occupies its slot: that is what keeps images aligned.
        if (model.captions) card.append(el(doc, 'figcaption', captionClass, image.alt));
        return card;
    };

    function renderStage() {
        editor.close();
        if (emptyAdd && addMenuTrigger === emptyAdd) closeAddMenu();
        emptyAdd = null;
        stageEvents.abort();
        stageEvents = new AbortController();
        const scope = stageEvents.signal;
        stage.replaceChildren();
        stage.dataset.layout = displayMode;
        gapLabel.hidden = displayMode === 'focus';
        sizeLabel.firstChild.textContent = {focus: '画框高度', row: '图片高度', grid: '网格大小'}[displayMode];
        stage.setAttribute('aria-label', {row: '横排图片', grid: '图片网格', focus: '主图与缩略图'}[displayMode]);
        if (!model.images.length) {
            const empty = el(doc, 'div', 'sig-empty');
            emptyAdd = addTrigger(empty, scope);
            emptyAdd.disabled = add.disabled;
            stage.append(empty);
        } else if (displayMode !== 'focus') {
            model.images.forEach((image, index) => stage.append(photo(image, index, scope, '')));
        } else {
            const image = selected();
            state.activeId = image.id;
            const main = el(doc, 'div', 'sig-main');
            main.append(photo(image, selectedIndex(), scope, 'sig-caption-focus'));
            const thumbs = el(doc, 'div', 'sig-thumbs');
            thumbs.setAttribute('role', 'group');
            thumbs.setAttribute('aria-label', '选择图片');
            model.images.forEach((entry, index) => {
                const b = button(`选择第 ${index + 1} 张图片`, '', () => {
                    state.activeId = entry.id;
                    renderStage(); sync();
                    stage.querySelector('[data-selected="true"]')?.focus({preventScroll: true});
                }, thumbs, {signal: scope});
                b.className = 'sig-thumb';
                const active = entry.id === state.activeId;
                b.dataset.selected = String(active);
                b.setAttribute('aria-pressed', String(active));
                const img = el(doc, 'img');
                img.src = imageURL(entry.src);
                img.alt = entry.alt || entry.name || `图片 ${index + 1}`;
                img.loading = index < 6 ? 'eager' : 'lazy';
                img.draggable = false;
                b.append(img);
            });
            stage.append(main, thumbs);
        }
        schedule();
    }

    function layout() {
        if (disposed || !stage.clientWidth) return;
        const width = stage.clientWidth;
        const scale = size.valueAsNumber;
        stage.style.setProperty('--sig-gap', C.clamp(gap.valueAsNumber, 0, 32, model.gap) + 'px');
        if (displayMode === 'grid') {
            stage.style.setProperty('--sig-cell', Math.round(208 * scale) + 'px');
        } else if (displayMode === 'row') {
            const boxes = C.rowFrames(model.images.map(measured), width, scale);
            stage.querySelectorAll(':scope > .sig-card').forEach((card, index) => {
                const box = boxes[index];
                if (!box) return;
                card.style.width = box.width + 'px';
                card.querySelector('.sig-photo').style.height = box.height + 'px';
            });
            // restoreRow marks re-renders that replaced the stage DOM; the saved
            // scroll position is meaningful only right after such a re-render.
            if (restoreRow) { stage.scrollLeft = state.scroll || 0; restoreRow = false; }
        } else if (model.images.length) {
            stage.querySelector('.sig-main .sig-photo').style.height = C.focusHeight(width, scale) + 'px';
            const strip = stage.querySelector('.sig-thumbs');
            const active = strip.querySelector('[aria-pressed="true"]');
            // Center the active thumbnail in the strip.
            if (active) strip.scrollLeft = Math.max(0, active.offsetLeft - strip.offsetLeft - (strip.clientWidth - active.clientWidth) / 2);
        }
        sync();
    }

    // ── Lightbox viewer ──────────────────────────────────────────────────────
    async function copyBitmap(image) {
        if (!win.navigator.clipboard?.write || typeof win.ClipboardItem !== 'function') {
            throw new Error('当前环境不支持写入图片剪贴板');
        }
        const blob = await clipboardImage(win, doc, imageURL(image.src));
        await win.navigator.clipboard.write([new win.ClipboardItem({[blob.type]: blob})]);
    }

    function openLightbox(start) {
        showPreview({
            doc, win, root, button, el, images: model.images, measured, imageURL, copyBitmap, copyFailure,
            isDisposed: () => disposed, warn,
            onClose(index) {
                state.activeId = model.images[index].id;
                if (displayMode === 'focus') { renderStage(); sync(); }
                const card = stage.querySelector(`[data-image-id="${state.activeId}"]`);
                card?.querySelector('.sig-photo')?.focus({preventScroll: true});
                if (displayMode !== 'focus' && index !== start) card?.scrollIntoView({block: 'nearest', inline: 'nearest'});
            },
        }, start);
    }

    const recover = async (only, appendStale = false) => {
        // setContent coalesces same-turn writes in SiYuan. Never race an import
        // against a mode/settings save using an earlier images snapshot.
        if (saving) {
            await saveFinished;
            if (disposed) {
                const live = Array.from(plugin.views.get(id) || []).find(v => v !== view && v.writable());
                return live?.recover(only, appendStale);
            }
        }
        if (!writable()) throw new Error('当前画廊只读');
        const entries = pendingEntries(appendStale, only);
        const additions = entries.flatMap(([, v]) => v.images || []);
        if (!additions.length) return;
        lockSave();
        try {
            await plugin.protect(id, additions);
            if (!writable()) return;
            const images = model.images.slice();
            const known = new Set(images.map(x => x.id));
            for (const [, batch] of entries) {
                if (batch.replace && !appendStale) {
                    const index = images.findIndex(x => x.id === batch.replace.id);
                    const {id, alt} = images[index];
                    images[index] = {...batch.images[0], id, alt};
                } else {
                    for (const image of batch.images) {
                        if (known.has(image.id)) continue;
                        images.push(image); known.add(image.id);
                    }
                }
            }
            const nextModel = C.normalize({...model, images});
            if (!setContent(C.serialize(nextModel))) throw new Error('插入被拒绝，图片仍在待恢复列表中。');
            model = nextModel;
            for (const [key] of entries) delete plugin.pending[key];
            await plugin.persistPending();
        } finally { unlockSave(); }
    };

    const view = {writable, recover, busy, dispose: null};
    if (!plugin.views.has(id)) plugin.views.set(id, new Set());
    plugin.views.get(id).add(view);

    root.addEventListener('paste', event => {
        if (event.target.closest('input,textarea,select') || !writable() || plugin.jobs.has(id) || !event.clipboardData) return;
        const input = plugin.readClipboard(event.clipboardData, doc);
        if (input.files.length || input.refs.length) {
            event.preventDefault(); event.stopPropagation();
            plugin.importImages(id, input);
        }
    }, {signal});
    root.addEventListener('dragover', event => {
        if (writable()) { event.preventDefault(); root.classList.add('sig-dragging'); }
    }, {signal});
    root.addEventListener('dragleave', event => {
        if (!root.contains(event.relatedTarget)) root.classList.remove('sig-dragging');
    }, {signal});
    root.addEventListener('drop', event => {
        root.classList.remove('sig-dragging');
        if (!writable() || plugin.jobs.has(id)) return;
        event.preventDefault(); event.stopPropagation();
        const input = plugin.readClipboard(event.dataTransfer, doc);
        if (input.files.length || input.refs.length) plugin.importImages(id, input);
    }, {signal});
    stage.addEventListener('scroll', () => {
        if (displayMode === 'row' && !restoreRow) { state.scroll = stage.scrollLeft; sync(); }
    }, {signal, passive: true});
    root.addEventListener('keydown', event => {
        if (event.key === 'Escape' && (addMenuTrigger || event.target.closest('.sig-link-panel'))) {
            event.preventDefault();
            event.stopPropagation();
            if (addMenuTrigger) closeAddMenu({restoreFocus: true});
            else closeLinkPanel({restoreFocus: true});
            return;
        }
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || event.target.closest('input,textarea,select,dialog,.sig-photo-menu,.sig-panel,.sig-modes,.sig-add-group,.sig-link-panel')) return;
        event.preventDefault();
        move(event.key === 'ArrowRight' ? 1 : -1);
    }, {signal});

    root.append(toolbar, picker, replacement, importStatus, conflict, linkPanel, singleOutput, panel, stage, status);
    shadow.append(root);
    renderStage(); busy();
    if (!panel.hidden && !imagesView.hidden) editor.locate();

    const observer = win.ResizeObserver ? new win.ResizeObserver(schedule) : null;
    observer?.observe(root);
    if (!observer) win.addEventListener('resize', schedule, {signal});
    if (writable()) queueMicrotask(() => { if (!disposed) plugin.protect(id, model.images).catch(warn); });

    view.dispose = () => {
        if (disposed) return;
        if (displayMode === 'row' && !restoreRow) state.scroll = stage.scrollLeft;
        disposed = true;
        events.abort(); stageEvents.abort(); observer?.disconnect();
        win.cancelAnimationFrame(frame); clearTimeout(noticeTimer);
        for (const dialog of root.querySelectorAll('dialog[open]')) dialog.close();
        plugin.views.get(id)?.delete(view);
        if (!plugin.views.get(id)?.size) plugin.views.delete(id);
    };
    return view.dispose;
};
