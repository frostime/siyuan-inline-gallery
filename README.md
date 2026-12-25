# Document Image Gallery · Inline Gallery

A simple gallery feature built on SiYuan custom blocks.

Type **`/gallery`** or **`/画廊`** in a normal document paragraph, select "Image Gallery" and press Enter. Keywords such as `图片画廊` and `hualang` are also supported, and the compact slash menu works as well.

![Row mode: a large horizontally scrolling row with captions centered under each image](docs/images/row-mode.png)

| Main-image mode | Edit mode |
| --- | --- |
| ![Main-image mode: full-width image with a centered thumbnail strip](docs/images/focus-mode.png) | ![Edit mode: image list and export](docs/images/edit-mode.png) |

## Views

The first three toolbar buttons switch between **Main image** (a stable frame with a thumbnail strip), **Row** (horizontal scrolling) and **Grid** (responsive columns without cropping). Each gallery saves its own view.

![Grid mode](docs/images/grid-mode.png)

Plugin settings let you choose the initial layout, size, gap and caption visibility for new galleries. Existing galleries keep their settings. The remote image preference applies to future imports.

Hover over an image and click `···` to edit the caption, copy the image or its Markdown, replace it in place, or remove it. Replacement preserves order and caption. Removal keeps the original asset; you can undo the last removal.

Click an image to preview it. Use the wheel to zoom and drag to pan. Closing the preview returns to the last image viewed. "Copy image" writes the visible image to the system clipboard as a PNG, so it can be pasted into a chat window or another editor without locating the asset file first. Workspace `assets/...` images and CORS-enabled remote images can be copied; an external image without CORS headers must be saved to the workspace first. If link import fails, save the image in your browser and then upload it. Animated GIF/WebP sources are copied as a single still frame, because the clipboard write path only accepts PNG. Copying never modifies the block, so it also works in read-only and publish mode.

## Image Import

Click `+` in the toolbar. **Upload image files** opens the file picker. **Add image links** accepts remote URLs, existing SiYuan paths (`assets/...`), and image Markdown, even in the same batch. **Recognize links** shows how many images will be referenced or downloaded. Nothing is imported until you confirm.

| Input | Behavior |
| --- | --- |
| Multi-file selection, drag & drop, clipboard screenshots/files | Saved to the global workspace `/assets/` via `/api/asset/upload` |
| SiYuan image HTML, image Markdown, `assets/...` paths | Existing paths are reused; when the clipboard contains both a local link and a bitmap, the link is reused first |
| HTML Base64 images | Converted to image files and uploaded; not written into block JSON |
| Remote image URLs | Downloaded by default; direct paste and drop immediately use the plugin preference |
| Keep external links | Select **Keep external links** after recognizing remote URLs; offline and cross-device access depend on the source site |

Progress is shown during import. Expand the failure list to inspect errors and retry only the failed items. This list is cleared on the next import or plugin unload. If an upload succeeded but the block write failed, use the toolbar recovery button instead of uploading again.

The plugin maintains a `custom-data-assets-gallery-*` block attribute for every local path, so that SiYuan's asset scan recognizes the images and they are not mistaken for "unreferenced items".

## Edit Mode

Clicking "Edit" in the toolbar **replaces** the gallery with the editing panel instead of stacking controls above the preview. Edit mode has two sections:

| Section | Content |
| --- | --- |
| Images | Drag the handle to reorder, sort by filename, reverse the order, edit captions, replace or remove images, and export Markdown |
| Display | Frame height or grid size, gap (row and grid only) and captions, with a **live preview** below |

The gallery is hidden in the "Images" section (ordering and captions do not need the rendering), and shown below the settings in the "Display" section (size and gap need live feedback). Click "Done" to return to browsing.

## Captions

Captions sit centered directly below each image, and images without a caption **reserve the same slot**, so a caption never shifts an image:

- Row and grid modes: a 22px single-line slot with ellipsis
- Main-image mode: a 44px two-line slot

Turning captions off removes the slots uniformly; nothing shifts per image.
