'use strict';
const assert = require('node:assert/strict');

module.exports = async function(run) {
    await run('wheel keeps the image point under the cursor; dragging pans and navigation resets fit', async p => {
        await p.evaluate(() => seed(3, 'focus'));
        await p.locator('.sig-photo').click();
        const dialog = p.getByRole('dialog');
        const image = dialog.locator('img');
        await p.waitForFunction(() => galleryQuery('dialog img').naturalWidth === 1200 &&
            galleryQuery('dialog [aria-label="适应窗口"]').getAttribute('aria-pressed') === 'true');
        const before = await image.boundingBox();
        const x = Math.round(before.x + before.width * .35);
        const y = Math.round(before.y + before.height * .45);
        await p.mouse.move(x, y);
        await p.mouse.wheel(0, -100);
        await p.waitForFunction(width => galleryQuery('dialog img').clientWidth > width + 1, before.width);
        const zoomed = await image.boundingBox();
        for (const [axis, size, point] of [['x', 'width', x], ['y', 'height', y]]) {
            const fraction = (point - before[axis]) / before[size];
            assert.ok(Math.abs(zoomed[axis] + fraction * zoomed[size] - point) < 2, `anchor ${axis}`);
        }
        await p.mouse.down();
        await p.mouse.move(x - 42, y - 18, {steps: 3});
        await p.mouse.up();
        await p.mouse.move(x, y);
        const moved = await image.boundingBox();
        assert.ok(Math.abs(moved.x - zoomed.x + 42) < 2);
        assert.ok(Math.abs(moved.y - zoomed.y + 18) < 2);
        await p.keyboard.press('ArrowRight');
        await p.waitForFunction(() => galleryQuery('dialog img').naturalWidth === 900 &&
            galleryQuery('dialog [aria-label="适应窗口"]').getAttribute('aria-pressed') === 'true');
        await p.keyboard.press('Escape');
        await p.locator('dialog.sig-lightbox').waitFor({state: 'detached'});
        assert.equal(await p.locator('.sig-thumb[aria-pressed=true]').getAttribute('aria-label'), '选择第 2 张图片');
        assert.equal(await p.locator('.sig-main .sig-photo').getAttribute('aria-label'), '放大第 2 张图片');
        assert.equal(await p.evaluate(() => commits), 0);
    });

    await run('closing preview brings the last viewed image into the row without saving', async p => {
        await p.emulateMedia({reducedMotion: 'reduce'});
        await p.evaluate(() => seed(8));
        await p.locator('.sig-photo').first().click();
        const dialog = p.getByRole('dialog');
        await dialog.getByRole('button', {name: '上一张', exact: true}).click();
        await dialog.getByRole('button', {name: '关闭预览'}).click();
        await dialog.waitFor({state: 'detached'});
        await p.waitForFunction(() => {
            const stage = galleryQuery('.sig-stage');
            const last = stage.lastElementChild.getBoundingClientRect();
            return last.right <= stage.getBoundingClientRect().right + 1 && last.width > 0;
        });
        assert.equal(await p.evaluate(() => commits), 0);
    });
};
