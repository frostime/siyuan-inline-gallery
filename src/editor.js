'use strict';

// One mounted editor owns ordering and per-photo commands. Only the last removal
// survives a host remount, alongside the gallery's existing transient selection.
module.exports = function createEditor({doc, root, section, images, state, signal, button, el, icon,
    imageURL, mutable, writable, commit, replace, copyMarkdown, copyImage, captions}) {
    const win = doc.defaultView;
    const name = image => image.name || image.src.split('/').pop();
    const sort = el(doc, 'select', 'sig-sort');
    sort.setAttribute('aria-label', '调整顺序');
    for (const text of ['调整顺序', '文件名升序', '文件名降序', '反转当前顺序']) {
        sort.append(el(doc, 'option', '', text));
    }
    sort.selectedIndex = 0;
    sort.firstChild.disabled = true;
    sort.hidden = images.length < 2;
    mutable.push(sort);
    sort.addEventListener('change', () => {
        const order = sort.selectedIndex;
        sort.selectedIndex = 0;
        const next = images.slice();
        if (order === 3) next.reverse();
        else {
            const collator = new Intl.Collator('zh-CN', {numeric: true, sensitivity: 'base'});
            next.sort((a, b) => collator.compare(name(a), name(b)) * (order === 1 ? 1 : -1));
        }
        commit({images: next});
    }, {signal});

    const list = el(doc, 'div', 'sig-list');
    section.append(sort, list);
    const move = (from, to) => {
        if (from === to || to < 0 || to >= images.length) return;
        const next = images.slice();
        next.splice(to, 0, next.splice(from, 1)[0]);
        commit({images: next});
    };
    const remove = index => {
        const image = images[index];
        const next = images.filter(x => x.id !== image.id);
        commit({images: next}, {accepted: () => {
            state.removed = {image, index};
            if (state.activeId === image.id) state.activeId = (next[index] || next[index - 1])?.id;
        }});
    };
    if (state.removed && images.some(x => x.id === state.removed.image.id)) delete state.removed;
    if (state.removed && writable()) {
        const {image, index} = state.removed;
        const undo = el(doc, 'div', 'sig-undo');
        undo.append(el(doc, 'span', '', `已从画廊移除 ${name(image)}`));
        mutable.push(button('撤销移除', 'recover', () => {
            const next = images.slice();
            next.splice(index, 0, image);
            commit({images: next}, {accepted: () => { state.activeId = image.id; delete state.removed; }});
        }, undo, {text: true}));
        button('关闭撤销提示', 'close', () => { delete state.removed; undo.remove(); }, undo);
        root.append(undo);
    }

    const updateCaption = (image, alt, show = captions) => commit({
        images: images.map(x => x.id === image.id ? {...x, alt} : x), captions: show,
    }, {accepted: () => { state.activeId = image.id; }});
    let dragging = null, marker = null;
    const clearMarker = () => { marker?.removeAttribute('data-drop'); marker = null; };
    const endDrag = () => { dragging = null; clearMarker(); };
    // Prevent internal moves from reaching the host or the gallery's file drop handler.
    for (const type of ['dragover', 'drop']) root.addEventListener(type, event => {
        if (dragging === null) return;
        event.preventDefault(); event.stopImmediatePropagation();
        clearMarker();
        const item = event.target.closest('.sig-item');
        if (!item) return;
        const box = item.getBoundingClientRect();
        const after = event.clientY > box.top + box.height / 2;
        if (type === 'dragover') {
            event.dataTransfer.dropEffect = 'move';
            marker = item; item.dataset.drop = after ? 'after' : 'before';
        } else {
            const slot = Number(item.dataset.index) + Number(after);
            move(dragging, slot > dragging ? slot - 1 : slot);
            endDrag();
        }
    }, {signal});

    images.forEach((image, index) => {
        const item = el(doc, 'div', 'sig-item');
        item.dataset.index = index;
        const handle = el(doc, 'span', 'sig-grip');
        handle.append(icon(doc, 'grip'));
        handle.title = '拖动调整顺序'; handle.draggable = true;
        handle.addEventListener('dragstart', event => {
            event.stopPropagation();
            if (root.getAttribute('aria-busy') === 'true' || !writable()) { event.preventDefault(); return; }
            dragging = index;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-gallery-move', image.id);
            event.dataTransfer.setDragImage(item, 8, 20);
        }, {signal});
        handle.addEventListener('dragend', endDrag, {signal});
        const thumb = el(doc, 'img', 'sig-edit-thumb');
        thumb.src = imageURL(image.src); thumb.alt = ''; thumb.loading = 'lazy'; thumb.draggable = false;
        const fields = el(doc, 'div', 'sig-edit-fields');
        fields.append(el(doc, 'span', 'sig-filename', `${index + 1}. ${name(image)}`));
        const alt = el(doc, 'input', 'sig-alt');
        alt.value = image.alt; alt.maxLength = 2000;
        alt.placeholder = '添加图片说明';
        alt.setAttribute('aria-label', `第 ${index + 1} 张图片说明`);
        alt.addEventListener('change', () => updateCaption(image, alt.value), {signal});
        fields.append(alt);
        const actions = el(doc, 'div', 'sig-item-actions');
        const up = button('向前移动', 'up', () => move(index, index - 1), actions);
        const down = button('向后移动', 'down', () => move(index, index + 1), actions);
        up.dataset.edge = String(index === 0);
        down.dataset.edge = String(index === images.length - 1);
        mutable.push(alt, up, down, button('替换图片', 'replace', () => replace(image.id), actions),
            button('从画廊移除，保留资源文件', 'remove', () => remove(index), actions));
        item.append(handle, thumb, fields, actions);
        list.append(item);
    });

    function locate() {
        const selected = images.findIndex(x => x.id === state.activeId);
        list.querySelector('.sig-current')?.classList.remove('sig-current');
        const row = list.children[selected];
        if (!row) return;
        row.classList.add('sig-current');
        const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
        list.scrollTop += offset - (list.clientHeight - row.clientHeight) / 2;
    }

    // A shared popover escapes horizontal overflow and keeps commands off the photo.
    const menu = el(doc, 'div', 'sig-photo-menu');
    menu.popover = 'auto';
    root.append(menu);
    const actions = el(doc, 'div');
    const form = el(doc, 'form', 'sig-caption-form');
    const field = el(doc, 'input', 'sig-alt');
    field.setAttribute('aria-label', '图片说明'); field.maxLength = 2000;
    const label = el(doc, 'label', 'sig-field');
    const show = el(doc, 'input'); show.type = 'checkbox';
    label.append(show, '显示说明');
    const save = el(doc, 'button', 'sig-button', '保存说明'); save.type = 'submit';
    form.append(field, label, save);
    menu.append(actions, form);
    let current, anchor;
    const place = () => {
        const box = anchor.getBoundingClientRect();
        menu.style.left = Math.max(4, Math.min(win.innerWidth - menu.offsetWidth - 4, box.right - menu.offsetWidth)) + 'px';
        menu.style.top = Math.max(4, Math.min(win.innerHeight - menu.offsetHeight - 4, box.bottom + 3)) + 'px';
    };
    const command = (text, glyph, callback, edits = false) => {
        const b = button(text, glyph, () => {
            menu.hidePopover();
            callback(images[current], current);
        }, actions, {text: true});
        if (edits) mutable.push(b);
    };
    if (writable()) {
        mutable.push(field, show, save, button('编辑说明', 'edit', () => {
            actions.hidden = true; form.hidden = false;
            field.value = images[current].alt; show.checked = captions;
            place(); field.focus(); field.select();
        }, actions, {text: true}));
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (await updateCaption(images[current], field.value, show.checked) && menu.isConnected) menu.hidePopover();
        }, {signal});
    }
    command('复制图片', 'copy', copyImage);
    command('复制图片 Markdown', 'copy', image => copyMarkdown([image]));
    if (writable()) {
        command('替换图片', 'replace', image => replace(image.id), true);
        command('从画廊移除', 'remove', (_, index) => remove(index), true);
    }
    function attach(card, index, scope) {
        const trigger = button(`第 ${index + 1} 张图片操作`, 'more', () => {
            if (menu.matches(':popover-open')) menu.hidePopover();
            current = index; anchor = trigger;
            state.activeId = images[index].id;
            form.hidden = true; actions.hidden = false;
            menu.showPopover(); place();
            actions.querySelector('button:enabled')?.focus({preventScroll: true});
        }, card, {signal: scope});
        trigger.classList.add('sig-more');
    }
    return {attach, locate, close: () => menu.hidePopover()};
};
