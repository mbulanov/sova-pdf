// Adapter for the pinned BentoPDF 2.8.12 editcore/app.js. Keep the minified
// identifiers here, never in the UI modules. Refuse an unreviewed engine.
const { createHash } = require('node:crypto');

// The page wrapper has the original File (before decryption) and owns
// BentoPDF's queue of pending fallback font loads. Keep its hold/resume
// behavior for both Save and Save As, including non-Latin keyboard layouts.
function patchEditorPage(source) {
  if (createHash('sha256').update(source).digest('hex') !== '39b913694495d2a2953d386bf7877a20d1f2f68362bf91df53973165f16bde50')
    throw Error('Unexpected BentoPDF editor page build');
  return source
    .replace('M.openFile(t[0])', 'M.openFile(t[0],null,undefined,e)')
    .replace('function I(e,t){let a=new Set', 'function I(e,t){const copy=()=>e.saveCopy();let a=new Set')
    .replace('t?.closest(`#save`)?h:', 't?.closest(`#sova-save-as`)?copy:t?.closest(`#save`)?h:')
    .replace('n&&t===`s`?_(e,h)', 'n&&(t===`s`||e.code==="KeyS")?_(e,e.shiftKey?copy:h)')
    .replace('e.target.id===`save`?h:null', 'e.target.id==="sova-save-as"?copy:e.target.id===`save`?h:null');
}

function patchEditor(source) {
  if (createHash('sha256').update(source).digest('hex') !== '33a0da514dc3b8021b842d8503a5f5ea861fa59515a08b8555662a4119649758')
    throw Error('Unexpected BentoPDF text editor build');
  const replace = (from, to) => {
    const parts = source.split(from);
    if (parts.length !== 2) throw Error('Missing or ambiguous editcore hook: ' + from);
    source = parts.join(to);
  };
  // Keep the original serialization (including signed documents and tags).
  // Discard the anchor download and premature dirty reset / close callback.
  replace('async function ir(){K(!0);', 'function ir(){return sova.save(sovaBytes)}async function sovaBytes(){K(!0);');
  replace('altText:n}),u.pendingAlt=[]', 'altText:n})');
  replace('let n=new Blob([t],{type:`application/pdf`}),r=document.createElement(`a`);r.href=URL.createObjectURL(n),r.download=u.fileName,r.click(),URL.revokeObjectURL(r.href),u.dirty=!1;let i=t.length/1024|0;ar?ar(i,u.fileName):y(`Saved `+i+` KB`)', 'return t');
  replace('async function rr(t,o=null,s){K(!1)', 'async function rr(t,o=null,s,original=t){if(!sova.canOpen())return;K(!1)');
  replace('l(`inspector`).hidden=!1,tr(),$()}', 'l(`inspector`).hidden=!1,tr(),$(),await sova.opened(original)}');
  replace('u.dirty&&(e.preventDefault(),e.returnValue=``)', 'sova.unsaved()&&(e.preventDefault(),e.returnValue=``)');
  // Once saved, a clean document can differ from the bytes opened on disk.
  replace('!u.dirty&&b()._originalBytes', '!u.dirty&&!sova.hasSaved&&b()._originalBytes');
  // PDFium retains the old font when its source run index is supplied,
  // even if the user picked another family. Detach only the changed runs.
  replace('await _r(t),Y(e=>{e.family=t})', 'await sova.font(t)');
  replace('n(u),xt(l,u),a.push(l)', 'n(u),xt(l,u),l.family!==e.family&&(l.sourceIndex=-1),a.push(l)');
  replace('sourceIndex:n}});V(`edit text`,t)', 'sourceIndex:r.family===t.family?n:-1}});V(`edit text`,t)');
  replace('t.italic=+!n(`italic`)', 't.italic=Number(t.italic)?0:sova.italic(t)');
  // A selection ending after an entire line includes its explicit newline.
  replace('let n=e.childNodes[r].textContent;t+=n.length', 'let c=e.childNodes[r],n=c.textContent;t+=(c.dataset?.nl==="1"?1:0)+n.length');
  replace('()=>Xt(e.dataset.l)', '()=>sova.list(e.dataset.l)');
  replace('e=>Yt(e.target.value)', '()=>sova.list("style")');
  return source + `
import { createEditor } from "/sova/editor.js";
export function saveCopy() { return sova.save(sovaBytes, true); }
const sova = createEditor({
  saveCopy, state:u, engine:b, update:$, toast:y, endEdit:K, beginEdit:W, goToPage:nr, fit:tr,
  style:Y, loadFont:_r, fonts:r.localFonts, parse:G, unpristine:we,
  parseMarker:Wt, roman:Ut, range:We, caret:Ue, setCaret:Ke, freeSelect:yt, span:$e,
  preview(edit,runs) {
    const p=b().previewParagraph(edit.para.id,H(runs),edit.para.format);
    if (!p?.lines?.length) return false;
    ze(edit.editable,runs,p,edit.para);
    ve(edit.para,edit.editable);
    edit.preview=p;
    Ze(edit,p);
    Xe(edit,p,runs);
    L();
    return true;
  }
});`;
}
module.exports = { patchEditor, patchEditorPage };
