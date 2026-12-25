# Changelog

All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-26

### Added

- 新增网格视图，根据宽度自动排列图片并完整显示内容。
- 编辑模式支持拖拽排序、按文件名升降序排列、反转顺序、替换单张图片和撤销最近一次移除。
- 图片快捷菜单支持修改说明、复制单张图片或其 Markdown、替换及移除图片。
- 可以在预览中滚轮缩放和拖动浏览，关闭后返回最后查看的图片。
- 接入思源原生插件设置，可指定新画廊的默认布局、大小、间距和说明显示，以及网络图片的默认处理方式。
- 批量导入显示进度，可重试上一批失败的图片；待恢复的替换不会覆盖已更改的原图。

### Changed

- 主图模式使用固定高度的画框，切换不同比例的图片时缩略图条不再上下跳动。
- 显示设置根据当前视图调整主图画框、横排图片或网格的大小，并在调节过程中实时预览。
- 网络图片在链接确认面板中选择下载到工作空间或保留外链。

### Fixed

- 主图模式切换不同比例的图片时，缩略图条和后续内容会上下移动。

### Changed

- 画廊的「+」菜单分为「上传图片文件」和「添加图片链接」，铅笔仍单独打开图片管理。
- 添加链接时先显示引用已有图片和下载网络图片的数量，确认后才导入。「返回修改」会保留原输入。

### Fixed

- 图片 Markdown、网络链接和思源资源路径混合粘贴时，裸链接与路径不再被漏掉。

## [0.3.0] - 2026-11-21

### Added

- 预览浮层新增「复制图片」：把当前图片以 PNG 写入系统剪贴板，可直接粘贴到聊天窗口或其他编辑器。`assets/` 本地图片和支持跨域的远程图片可复制，外链缺 CORS 头时提示先下载到 assets；动图只复制静态单帧。
- 插件图标 `icon.png`（源稿 `assets/icon.svg`），集市列表与插件设置页显示。

### Changed

- 新建画廊默认使用主图模式；工具栏的视图按钮改为「主图」在前、「横排」在后。已有画廊保存的视图不变，v1 画廊仍迁移到横排。
- 打包产物改为集市要求的 `package.zip`；发布工作流不再重命名资产。

## [0.2.0] - 2026-11-15

### Added

- 编辑模式：点击「编辑」后编辑面板替换画廊，而不是在画廊上方叠加控件；面板分「图片」与「显示」两个分区，点「完成」回到浏览。
- 「显示」分区在设置下方直接显示画廊，调整图片大小、间距、说明时能看到实时效果；「图片」分区隐藏画廊，因为排序和写说明不需要看渲染结果。
- 「添加图片」粘入地址或 Markdown 后立即显示解析结果（将导入几项、还有几行未被识别），再决定是否导入。
- 复制失败时以只读输出框显示 Markdown，可直接手动复制。

### Changed

- 图片说明固定在图片正下方居中，并改为固定槽位：行模式单行、主图模式两行。没有说明的图片同样占位，因此说明不再改变同排图片的位置。
- 编辑面板中的导入与导出从同一个折叠区拆成两个独立分区；「保存到 assets」改为「下载到 assets」，「复制图片 Markdown」改为「复制为 Markdown」。

### Fixed

- 有说明的图片在行模式中比同排图片上移，主图模式翻到无说明的图片时下方缩略图条被顶动（约 27px）。

## [0.1.0] - 2026-11-14

### Added

- 基于自定义块的图片画廊，通过 `/gallery`、`/画廊` 或拼音关键词插入。
- 横排与主图两套显示方式，居中缩略图条、纯图标工具栏、方向键切换。
- 多文件选择、拖放、剪贴板截图与文件、图片 HTML、图片 Markdown、`assets/...` 路径、网络图片 URL 导入；网络图片可下载到 assets 或保留外链。
- 上传批次保留恢复记录，写入被拒或原编辑器关闭后可重试插入。
- 为每个本地路径维护 `custom-data-assets-gallery-*` 块属性，避免资源被误判为未引用。
- 只读与发布模式下的本地浏览。

[Unreleased]: https://github.com/frostime/siyuan-inline-gallery/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/frostime/siyuan-inline-gallery/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/frostime/siyuan-inline-gallery/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/frostime/siyuan-inline-gallery/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/frostime/siyuan-inline-gallery/releases/tag/v0.2.0
