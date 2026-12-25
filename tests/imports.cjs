'use strict';
const assert = require('node:assert/strict');

module.exports = async function(run) {
    const blockId = '20261113000000-abcdefg';
    const retry = p => p.getByRole('button', {name: '重试失败项', exact: true});
    const uploads = p => p.evaluate(() => calls.filter(x => x.url === '/api/asset/upload').length);

    await run('mixed import shows progress and retries only failed files and remote downloads', async p => {
        const remote = 'https://cdn.example.com/retry.svg';
        let downloads = 0, release;
        const gate = new Promise(resolve => { release = resolve; });
        await p.route(remote, async route => {
            if (++downloads === 1) {
                await gate;
                return route.fulfill({status: 503, headers: {'access-control-allow-origin': '*'}, body: ''});
            }
            return route.fulfill({headers: {'content-type': 'image/svg+xml', 'access-control-allow-origin': '*'},
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"/>'});
        });
        await p.evaluate(async ({blockId, remote}) => {
            failNext = true;
            window.job = plugin.importImages(blockId, {
                files: [await makeFile('retry.png'), await makeFile('ok.png')],
                refs: [{src: remote, alt: 'Remote caption'}],
            }, false);
        }, {blockId, remote});
        try {
            await p.waitForFunction(id => plugin.jobs.get(id)?.done === 2, blockId);
            const status = p.locator('.sig-import-status');
            assert.ok(await status.isVisible());
            assert.match(await status.textContent(), /2\s*\/\s*3/);
        } finally { release(); }
        await p.evaluate(() => window.job);
        assert.deepEqual(await p.evaluate(() => model.images.map(i => i.name)), ['ok.png']);
        assert.match(await p.locator('.sig-import-status').textContent(), /retry\.png/);
        await p.evaluate(() => { plugin.defaults = {...plugin.defaults, keepRemote: true}; });
        await retry(p).click();
        await p.waitForFunction(() => !plugin.jobs.size && model.images.length === 3);
        assert.equal(downloads, 2);
        assert.equal(await uploads(p), 4);
        assert.deepEqual(await p.evaluate(() => model.images.map(i => i.alt || i.name).sort()),
            ['Remote caption', 'ok.png', 'retry.png']);
        assert.ok(await retry(p).isHidden());
        await p.unroute(remote);
    });

    await run('replacement retry and pending recovery preserve the target id, order and latest caption', async p => {
        await p.evaluate(() => { seed(3); failNext = true; });
        await p.getByRole('button', {name: '编辑', exact: true}).click();
        const choose = p.waitForEvent('filechooser');
        await p.locator('.sig-item').nth(1).getByRole('button', {name: '替换图片', exact: true}).click();
        await (await choose).setFiles({name: 'new.svg', mimeType: 'image/svg+xml',
            buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="70"/>')});
        await retry(p).waitFor();
        assert.equal(await p.evaluate(() => model.images[1].src), 'assets/sample-1.svg');
        await p.evaluate(() => { rejectWrites = true; });
        await retry(p).click();
        await p.waitForFunction(() => !plugin.jobs.size && Object.values(store['pending.json'] || {}).length === 1);
        assert.ok(await retry(p).isHidden());
        await p.evaluate(async () => {
            cleanup(); plugin.onunload(); plugin = new Gallery(); await plugin.onload();
            rejectWrites = false;
            model.images[1].alt = 'Edited before recovery';
            render(model);
        });
        await p.getByRole('button', {name: '恢复待插入图片', exact: true}).click();
        await p.waitForFunction(() => !Object.keys(plugin.pending).length);
        const images = await p.evaluate(() => model.images);
        assert.deepEqual(images.map(i => i.id), ['sample0', 'sample1', 'sample2']);
        assert.equal(images[1].alt, 'Edited before recovery');
        assert.equal(images[1].name, 'new.svg');
        assert.match(images[1].src, /^assets\/upload-/);
        assert.deepEqual([images[1].width, images[1].height], [100, 70]);
        assert.equal(await uploads(p), 2);
    });

    await run('a stale replacement cannot overwrite a newer photo or block unrelated recovery', async p => {
        await p.evaluate(() => seed(2));
        const replace = async name => {
            await p.locator('.sig-item').first().getByRole('button', {name: '替换图片'}).click();
            await p.locator('.sig-replace').setInputFiles({name, mimeType: 'image/svg+xml',
                buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"/>')});
            await p.waitForFunction(() => !plugin.jobs.size);
        };
        await p.getByRole('button', {name: '编辑', exact: true}).click();
        await p.evaluate(() => { rejectWrites = true; });
        await replace('old.svg');
        await p.evaluate(async id => {
            await plugin.importImages(id, {files: [await makeFile('other.png')], refs: []});
            rejectWrites = false;
        }, blockId);
        await replace('latest.svg');
        await p.getByRole('button', {name: '恢复待插入图片', exact: true}).click();
        await p.waitForFunction(() => model.images.length === 3);
        assert.deepEqual(await p.evaluate(() => model.images.map(x => x.name)), ['latest.svg', 'fixture-1.svg', 'other.png']);
        await p.getByRole('button', {name: '追加为新图片'}).click();
        await p.waitForFunction(() => model.images.length === 4);
        assert.equal(await p.evaluate(() => model.images[3].name), 'old.svg');
    });

    await run('staging errors never make a successful upload eligible for reupload', async p => {
        await p.evaluate(async id => {
            const save = plugin.saveData.bind(plugin);
            plugin.saveData = async (key, data) => {
                if (key === 'pending.json') {
                    plugin.saveData = save;
                    throw new Error('temporary storage failure');
                }
                return save(key, data);
            };
            failNext = true;
            await plugin.importImages(id, {files: [await makeFile('failed.png'), await makeFile('staged.png')], refs: []});
        }, blockId);
        await retry(p).click();
        await p.waitForFunction(() => !plugin.jobs.size);
        assert.equal(await uploads(p), 3);
        assert.deepEqual(await p.evaluate(() => model.images.map(i => i.name).sort()), ['failed.png', 'staged.png']);
    });
};
