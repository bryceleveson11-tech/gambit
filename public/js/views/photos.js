import { $, esc, icon, hydrateIcons, formatDate, relativeDate } from '../utils.js';
import { openOverlay, confirmDialog, toast } from '../ui.js';
import { getPhotos, deletePhoto, clearPhotos } from '../photos.js';

export function mountPhotos(root, ctx) {
  let photos = getPhotos();
  const onDownloadComplete = (event) => {
    const detail = event.detail || {};
    if (detail.canceled) {
      toast('Download cancelled', '', 'info', 2400);
      return;
    }
    if (detail.ok) toast('Download complete', detail.filename || 'Photo saved', 'success', 4200);
    else toast('Download failed', detail.error || 'Could not save the photo.', 'error', 5000);
  };
  window.addEventListener('gambit:download-complete', onDownloadComplete);

  function render() {
    photos = getPhotos();
    root.innerHTML = `
      <div class="photos-view">
        <div class="photos-hero">
          <div>
            <span class="eyebrow">Board photos</span>
            <h2>Keep the moments worth seeing.</h2>
            <p>Brilliant moves are saved automatically. Press <kbd>P</kbd> on any board to capture it, then come back here to view, download, or delete the collection.</p>
          </div>
          <div class="photos-actions">
            <span class="photos-count">${photos.length} photo${photos.length === 1 ? '' : 's'}</span>
            ${photos.length ? `<button class="btn btn-ghost btn-sm" id="clearPhotos" type="button">${icon('trash', 15)} Clear all</button>` : ''}
            <button class="btn btn-secondary btn-sm" id="photosBackToPlay" type="button">${icon('swords', 15)} Open a board</button>
          </div>
        </div>
        ${
          photos.length
            ? `<div class="photo-grid">${photos.map((photo) => `
                <article class="photo-card">
                  <button class="photo-open" type="button" data-open-photo="${esc(photo.id)}" aria-label="Open ${esc(photo.label)}">
                    <span class="photo-thumb"><img src="${esc(photo.dataUrl)}" alt="${esc(photo.label)}" /></span>
                    <span class="photo-card-copy">
                      <strong>${esc(photo.label)}</strong>
                      <span>${esc(formatDate(photo.createdAt))} · ${esc(photo.kind === 'brilliant' ? 'auto brilliant' : 'manual')}</span>
                    </span>
                  </button>
                  <button class="photo-delete" type="button" data-delete-photo="${esc(photo.id)}" aria-label="Delete photo">${icon('trash', 14)}</button>
                </article>`).join('')}</div>`
            : `<div class="card photos-empty">
                <span class="photos-empty-icon">${icon('camera', 32)}</span>
                <h3>No photos yet.</h3>
                <p>Find a brilliant move or press <kbd>P</kbd> while a board is open. Gambit will keep the picture here.</p>
                <button class="btn btn-primary btn-sm" id="emptyPhotoPlay" type="button">${icon('swords', 15)} Open a board</button>
              </div>`
        }
      </div>`;
    hydrateIcons(root);
    bind();
  }

  function openPhoto(photo) {
    const handle = openOverlay(
      `<div class="photo-lightbox">
        <div class="photo-lightbox-image"><img src="${esc(photo.dataUrl)}" alt="${esc(photo.label)}" /></div>
        <div class="photo-lightbox-copy">
          <span class="eyebrow">${esc(photo.kind === 'brilliant' ? 'Automatic brilliant capture' : 'Saved board photo')}</span>
          <h2>${esc(photo.label)}</h2>
          <p>${esc(formatDate(photo.createdAt))} · ${esc(relativeDate(photo.createdAt))}</p>
          <div class="modal-actions photo-lightbox-actions">
            <button class="btn btn-primary btn-sm" id="downloadPhotoButton" type="button">${icon('download', 15)} Download</button>
            <button class="btn btn-ghost btn-sm" id="deletePhotoFromLightbox" type="button">${icon('trash', 15)} Delete</button>
          </div>
        </div>
      </div>`,
      { className: 'modal-photo', scroll: true },
    );
    if (!handle) return;
    hydrateIcons(handle.overlay);
    handle.overlay.querySelector('#downloadPhotoButton')?.addEventListener('click', (event) => {
      downloadPhoto(photo, event.currentTarget);
    });
    handle.overlay.querySelector('#deletePhotoFromLightbox')?.addEventListener('click', async () => {
      const confirmed = await confirmDialog({
        title: 'Delete this photo?',
        body: 'It will be removed from your Photos collection.',
        confirmText: 'Delete',
        danger: true,
      });
      if (!confirmed) return;
      deletePhoto(photo.id);
      handle.close();
      render();
    });
  }

  function photoFilename(photo) {
    return `gambit-${photo.kind === 'brilliant' ? 'brilliant' : 'board'}-${photo.id}.jpg`;
  }

  async function withDownloadButton(button, task) {
    if (!button) return task();
    const original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="spinner spinner-xs"></span> Saving…`;
    try {
      return await task();
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.innerHTML = original;
      }
    }
  }

  async function downloadPhoto(photo, button) {
    const filename = photoFilename(photo);
    const nativeBridge = window.webkit?.messageHandlers?.gambitDownload;
    if (nativeBridge) {
      await withDownloadButton(button, async () => {
        window.__gambitPendingPhotoDownload = { filename };
        nativeBridge.postMessage({ dataUrl: photo.dataUrl, filename });
        toast('Saving photo…', 'Choose where to save it.', 'info', 2200);
      });
      return;
    }

    if (typeof window.showSaveFilePicker === 'function') {
      await withDownloadButton(button, async () => {
        try {
          const blob = await (await fetch(photo.dataUrl)).blob();
          const handle = await window.showSaveFilePicker({
            suggestedName: filename,
            types: [{ description: 'JPEG image', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } }],
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          toast('Download complete', filename, 'success', 4200);
        } catch (err) {
          if (err?.name === 'AbortError') toast('Download cancelled', '', 'info', 2400);
          else toast('Download failed', err?.message || 'Could not save the photo.', 'error', 5000);
        }
      });
      return;
    }

    const link = document.createElement('a');
    link.href = photo.dataUrl;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    toast('Download started', 'Your browser is saving the photo.', 'info', 3200);
  }

  function bind() {
    for (const button of root.querySelectorAll('[data-open-photo]')) {
      button.addEventListener('click', () => {
        const photo = photos.find((entry) => entry.id === button.dataset.openPhoto);
        if (photo) openPhoto(photo);
      });
    }
    for (const button of root.querySelectorAll('[data-delete-photo]')) {
      button.addEventListener('click', async () => {
        const photo = photos.find((entry) => entry.id === button.dataset.deletePhoto);
        if (!photo) return;
        const confirmed = await confirmDialog({
          title: 'Delete this photo?',
          body: `“${photo.label}” will be removed from your Photos collection.`,
          confirmText: 'Delete',
          danger: true,
        });
        if (!confirmed) return;
        deletePhoto(photo.id);
        render();
      });
    }
    $('#clearPhotos', root)?.addEventListener('click', async () => {
      const confirmed = await confirmDialog({
        title: 'Clear all photos?',
        body: 'Every saved board photo will be removed. This cannot be undone.',
        confirmText: 'Clear photos',
        danger: true,
      });
      if (!confirmed) return;
      clearPhotos();
      render();
      toast('Photos cleared', '', 'info', 2200);
    });
    $('#photosBackToPlay', root)?.addEventListener('click', () => ctx.navigate('play'));
    $('#emptyPhotoPlay', root)?.addEventListener('click', () => ctx.navigate('play'));
  }

  render();
  return () => {
    window.removeEventListener('gambit:download-complete', onDownloadComplete);
  };
}
