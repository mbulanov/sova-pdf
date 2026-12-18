// Entry point injected into the editor module by editor-patch.js.
import { setupPages } from './pages.js';
import { setupLists } from './lists.js';

export function createEditor(api) {
  const { state, engine, endEdit, update, toast, fonts } = api;
  const { t } = JSON.parse(document.getElementById('sova-data').textContent);
  const root = document.getElementById('text-editor-app');
  const save = document.getElementById('save');
  const key = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+';
  save.removeAttribute('data-i18n-title');
  save.title = t.save + ' (' + key + 'S)';
  save.firstElementChild.className = 'ph ph-floppy-disk';
  const label = save.querySelector('span');
  label.removeAttribute('data-i18n');
  label.textContent = t.save;
  const copy = document.createElement('button');
  copy.className = 'btn';
  copy.id = 'sova-save-as';
  copy.textContent = t.saveAs;
  copy.title = t.saveAs + ' (' + key + 'Shift+S)';
  save.after(copy);

  let busy = false;
  let ready, pendingFont;
  const pages = setupPages(api, t);
  const list = setupLists(api, t);

  copy.onclick = api.saveCopy;
  function shortcut(e) {
    if (root.hidden || !engine()?.doc) return;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!busy && !e.repeat) (e.shiftKey ? copy : save).click();
    } else if (busy) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  function unsaved() {
    const edit = state.editing;
    return busy || state.dirty || (edit && !edit.pristine && (!edit.newGeom || edit.editable.textContent.trim()));
  }
  function italic(run) {
    // editcore value 2 shears the original glyphs, preserving the font
    // and non-Latin characters when no genuine italic face is available.
    const style = Number(run.bold) ? '11' : '01';
    return fonts.has(run.family + '|' + style) ? 1 : 2;
  }
  return {
    list, unsaved, italic, hasSaved: false,
    canOpen() {
      if (busy) return false;
      if (state.editing) endEdit(true);
      return !state.dirty || window.confirm(t.unsavedDetail);
    },
    async opened(file) {
      // openFile runs after the wrapper installed its capture listener.
      // It gets first refusal while fallback fonts are pending.
      window.addEventListener('keydown', shortcut, true);
      this.hasSaved = false;
      ready = window.sovaFile.open(file);
      state.pendingAlt = [];
      pages.open();
      await ready;
    },
    async font(family) {
      if (busy) return;
      const target = state.editing || state.selection;
      const request = pendingFont = api.loadFont(family);
      await request;
      if (request !== pendingFont) return;
      pendingFont = null;
      if (!target || target !== (state.editing || state.selection)) return;
      if (!fonts.has(family)) return toast(t.fontError);
      api.style(run => {
        if (run.family === family || run.atomic === '1') return;
        run.src = '-1';
        run.family = family;
        delete run.docfont;
        if (Number(run.italic)) run.italic = italic(run);
      });
    },
    async save(serialize, as = false) {
      if (busy || !engine()?.doc) return;
      busy = true;
      try {
        if (pendingFont) await pendingFont;
        endEdit(true);
        root.inert = true;
        if (!await ready) throw Error();
        const bytes = await serialize();
        if (!bytes) throw Error();
        const result = await window.sovaFile.save(bytes, as);
        if (result.status === 'saved') {
          this.hasSaved = true;
          state.dirty = false;
          document.getElementById('docName').textContent = result.name;
          toast(t.saved + ' · ' + result.name);
        } else toast(t[result.status]);
        update();
      } catch {
        toast(t.saveError);
      } finally {
        root.inert = false;
        busy = false;
      }
    }
  };
}
