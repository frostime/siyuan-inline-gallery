'use strict';

const {Setting, showMessage} = require('siyuan');
const {DEFAULTS, clamp} = require('./core.js');
const FILE = 'settings.json';

function defaults(data) {
    return {
        layout: ['focus', 'row', 'grid'].includes(data?.layout) ? data.layout : DEFAULTS.layout,
        size: typeof data?.size === 'number' ? clamp(data.size, .6, 1.5, DEFAULTS.size) : DEFAULTS.size,
        gap: typeof data?.gap === 'number' ? clamp(data.gap, 0, 32, DEFAULTS.gap) : DEFAULTS.gap,
        captions: typeof data?.captions === 'boolean' ? data.captions : DEFAULTS.captions,
        keepRemote: data?.keepRemote === true,
    };
}

module.exports = async function setupSettings(plugin) {
    plugin.defaults = defaults();
    try {
        plugin.defaults = defaults(await plugin.loadData(FILE));
    } catch (error) {
        console.warn('Inline Gallery: could not load settings', error);
    }
    if (!Setting || plugin.stopped) return;

    const fields = {};
    plugin.setting = new Setting({
        async confirmCallback() {
            const next = defaults({
                layout: fields.layout.value, size: fields.size.valueAsNumber / 100,
                gap: fields.gap.valueAsNumber, captions: fields.captions.checked,
                keepRemote: fields.keepRemote.checked,
            });
            try {
                await plugin.saveData(FILE, next);
                plugin.defaults = next;
            } catch {
                showMessage('无法保存画廊设置，仍使用原设置。', 5000, 'error');
            }
        },
    });

    // Recreate controls on open so cancelled edits never become defaults.
    function add(key, title, create, description) {
        plugin.setting.addItem({title, description, createActionElement() {
            const field = create(plugin.defaults[key]);
            field.setAttribute('aria-label', title);
            fields[key] = field;
            return field;
        }});
    }
    const number = (value, min, max, step) => Object.assign(document.createElement('input'),
        {className: 'b3-text-field', type: 'number', min, max, step, value});
    const toggle = checked => Object.assign(document.createElement('input'),
        {className: 'b3-switch', type: 'checkbox', checked});
    add('layout', '默认布局', value => {
        const select = document.createElement('select');
        select.className = 'b3-select';
        select.append(new Option('主图', 'focus'), new Option('横排', 'row'), new Option('网格', 'grid'));
        select.value = value;
        return select;
    }, '布局、图片大小、间距和说明仅对新建画廊生效。');
    add('size', '图片大小（%）', value => number(Math.round(value * 100), 60, 150, 5));
    add('gap', '图片间距（px）', value => number(value, 0, 32, 1));
    add('captions', '显示图片说明', toggle);
    add('keepRemote', '默认保留外链', toggle, '添加网络图片时，默认保留外链而不下载到工作空间。');
};
