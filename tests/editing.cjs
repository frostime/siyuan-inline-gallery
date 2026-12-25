'use strict';
const assert = require('node:assert/strict');

module.exports = async function(run) {
    const button = (p, name) => p.getByRole('button', {name, exact: true});
    const ids = p => p.evaluate(() => model.images.map(i => i.id));
    await run('grid reflows without cropping, and a live size preview does not save until release', async p => {
        await p.evaluate(() => seed(9, 'focus'));
        await button(p, '编辑').click();
        await p.getByRole('tab', {name: '显示'}).click();
        assert.ok(await p.locator('.sig-number').isHidden());
        const height = await p.locator('.sig-photo').evaluate(e => e.clientHeight);
        await p.locator('.sig-range').evaluate(e => { e.value = '.7'; e.dispatchEvent(new Event('input')); });
        await p.waitForFunction(h => galleryQuery('.sig-photo').clientHeight < h, height);
        assert.equal(await p.evaluate(() => commits), 0);
        await p.locator('.sig-range').evaluate(e => e.dispatchEvent(new Event('change')));
        await p.waitForFunction(() => model.size === .7);
        await button(p, '网格').click();
        await p.waitForFunction(() => model.layout === 'grid');
        const columns = () => p.locator('.sig-stage').evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length);
        const wide = await columns();
        assert.ok(wide > 1);
        assert.ok(await p.locator('.sig-number').isVisible());
        await p.setViewportSize({width: 380, height: 850});
        assert.ok(await columns() < wide);
        assert.ok(await p.locator('.sig-stage').evaluate(e => e.scrollWidth <= e.clientWidth + 1 &&
            [...e.querySelectorAll('img')].every(i => getComputedStyle(i).objectFit === 'contain')));
    });
    await run('drag, sort and undo keep the selected image and never upload or delete assets', async p => {
        await p.evaluate(() => seed(4, 'focus'));
        const strip = p.locator('.sig-thumbs');
        const before = await strip.boundingBox();
        await button(p, '选择第 4 张图片').click();
        await p.locator('.sig-photo img').evaluate(img => img.decode());
        await p.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        assert.equal((await strip.boundingBox()).y, before.y);
        await button(p, '编辑').click();
        assert.equal(await p.locator('.sig-current').getAttribute('data-index'), '3');
        await p.locator('.sig-grip').last().dragTo(p.locator('.sig-item').first(), {targetPosition: {x: 25, y: 5}});
        await p.waitForFunction(() => model.images[0].id === 'sample3');
        assert.deepEqual(await ids(p), ['sample3', 'sample0', 'sample1', 'sample2']);
        await p.locator('.sig-sort').selectOption({label: '文件名升序'});
        await p.waitForFunction(() => model.images[0].id === 'sample0');
        await p.locator('.sig-sort').selectOption({label: '反转当前顺序'});
        await p.waitForFunction(() => model.images[0].id === 'sample3');
        await button(p, '从画廊移除，保留资源文件').first().click();
        await button(p, '撤销移除').click();
        await p.waitForFunction(() => model.images.length === 4);
        assert.deepEqual(await ids(p), ['sample3', 'sample2', 'sample1', 'sample0']);
        assert.ok(await p.evaluate(() => !calls.some(x => x.url.includes('/asset/') || x.url.includes('removeFile'))));
    });
    await run('single-image actions target the chosen grid cell and hide writes in read-only mode', async p => {
        await p.evaluate(() => {
            seed(4, 'grid');
            Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async text => { window.exported = text; }}});
        });
        const menu = p.locator('.sig-photo-menu');
        await button(p, '第 3 张图片操作').click();
        await button(menu, '编辑说明').click();
        await menu.getByRole('textbox').fill('第三张');
        await menu.getByRole('checkbox').check();
        await button(menu, '保存说明').click();
        await p.waitForFunction(() => model.captions && model.images[2].alt === '第三张');
        await p.evaluate(() => { siyuan.config.readonly = true; render(); });
        await button(p, '第 3 张图片操作').click();
        assert.ok(await button(menu, '编辑说明').isHidden());
        await button(menu, '复制图片 Markdown').click();
        assert.equal(await p.evaluate(() => exported), '![第三张](<assets/sample-2.svg>)');
    });
};
