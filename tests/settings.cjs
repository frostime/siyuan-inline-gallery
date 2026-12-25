'use strict';
const assert = require('node:assert/strict');

module.exports = async function(run) {
    await run('native defaults survive reload and seed new galleries without changing existing blocks', async p => {
        const result = await p.evaluate(async () => {
            seed(2, 'row');
            const original = raw;
            const [layout, size, gap, captions, keepRemote] = plugin.setting.open();
            layout.value = 'grid';
            size.value = '125';
            gap.value = '0';
            captions.checked = keepRemote.checked = true;
            await plugin.setting.confirmCallback();
            cleanup();
            plugin.onunload();
            plugin = new Gallery();
            await plugin.onload();
            render(original);
            let inserted;
            plugin.protyleSlash[0].callback({protyle: {lute: {Md2BlockDOM: md => md}},
                insert: md => { inserted = JSON.parse(md.split(';;;')[1].split('\n').slice(1).join('\n')); }});
            return {inserted, original, keepRemote: plugin.setting.open()[4].checked};
        });
        assert.deepEqual(result.inserted, {version: 2, layout: 'grid', size: 1.25, gap: 0, captions: true, images: []});
        assert.equal(result.keepRemote, true);
        assert.equal(await p.locator('.sig-stage').getAttribute('data-layout'), 'row');
        assert.deepEqual(await p.evaluate(() => ({raw, commits})), {raw: result.original, commits: 0});
    });
};
