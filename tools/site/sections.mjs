import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { escapeText, assertPagePath } from './render.mjs';

const DIRECTIONS = ['institute', 'kns', 'kspp', 'consortium'];
const PRIORITIES = ['home', 'news', 'about', 'education'];
const relative = (from, to) => { const path = posix.relative(posix.dirname(from), to); return path.startsWith('../') ? path : './' + path; };
const named = value => typeof value === 'string' && value.trim() === value && value.length > 0 && !/[\u0000-\u001f\u007f]/.test(value);
const distinct = values => Array.isArray(values) && values.every(named) && new Set(values).size === values.length;

export function validateSections(registry) {
  assert.ok(Array.isArray(registry.sections) && registry.sections.length, 'Section: nonempty array required');
  const sections = new Map(), materials = new Map(registry.materials.map(m => [m.id, m]));
  const addresses = new Set(registry.addresses.map(a => a.id)), issues = new Set(registry.issues.map(i => i.id));
  for (const section of registry.sections) {
    assert.ok(section && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(section.id) && !sections.has(section.id), 'Section.id: unique ID required');
    sections.set(section.id, section);
    assert.ok(named(section.title), 'Section.title: full nonempty label required');
    assert.ok(['direction', 'section', 'service'].includes(section.kind), 'Section.kind');
    assert.ok(['observed', 'reviewed'].includes(section.structureState), 'Section.structureState');
    assert.ok(Number.isSafeInteger(section.order) && section.order >= 0, 'Section.order');
    assert.ok(section.parentId === null || named(section.parentId), 'Section.parentId');
    assert.ok(distinct(section.sourceAddressIds) && section.sourceAddressIds.length && section.sourceAddressIds.every(id => addresses.has(id)), 'Section.sourceAddressIds');
    assert.ok(distinct(section.childrenOrder), 'Section.childrenOrder');
    assert.ok(distinct(section.issueIds) && section.issueIds.every(id => issues.has(id)), 'Section.issueIds');
    if (section.landingMaterialId !== null) {
      assert.ok(materials.has(section.landingMaterialId) && materials.get(section.landingMaterialId).sectionId === section.id, 'Section.landingMaterialId: same-section material required');
    }
  }
  const roots = registry.sections.filter(s => s.parentId === null).sort((a,b) => a.order - b.order);
  assert.deepEqual(roots.map(s => s.id), DIRECTIONS, 'Section: four source directions in order required');
  const children = new Map([[null, roots]]), ancestors = new Map();
  for (const section of registry.sections) {
    assert.equal(section.kind === 'direction', section.parentId === null, 'Section: directions must be roots');
    if (section.parentId !== null) assert.ok(sections.has(section.parentId), 'Section.parentId: unknown parent');
    const seen = new Set([section.id]), chain = []; let parent = sections.get(section.parentId);
    while (parent) {
      assert.ok(!seen.has(parent.id) && chain.length < 32, 'Section.parentId: cycle/depth limit');
      seen.add(parent.id); chain.unshift(parent.id); parent = sections.get(parent.parentId);
    }
    ancestors.set(section.id, chain);
    const direct = registry.sections.filter(s => s.parentId === section.id).sort((a,b) => a.order - b.order);
    assert.equal(new Set(direct.map(s => s.order)).size, direct.length, 'Section.order: sibling collision');
    assert.deepEqual(section.childrenOrder, direct.map(s => s.id), 'Section.childrenOrder: complete ordered direct children required');
    children.set(section.id, direct);
  }
  assert.equal(new Set(roots.map(s => s.order)).size, roots.length, 'Section.order: direction collision');
  for (const material of registry.materials) assert.ok(sections.has(material.sectionId), 'Material.sectionId: unknown section');
  return { sections, materials, roots, children, ancestors };
}

// Обычные HTML-ссылки и нативный details. Не новый JS-компонент и не menu-role.
export function renderSectionNavigation(registry, materialId) {
  const graph = validateSections(registry);
  const emitted = new Map(registry.materials.filter(m => m.contentState === 'reviewed').map(m => [m.id,m]));
  const current = emitted.get(materialId); assert.ok(current, 'section navigation: ready current material required');
  for (const material of emitted.values()) assertPagePath(material.targetPath);
  for (const id of PRIORITIES) assert.ok(emitted.has(id), 'section navigation: baseline priority must be ready');
  const link = (material, label, className = '') => `<a${className ? ` class="${className}"` : ''} href="${relative(current.targetPath, material.targetPath)}"${material.id === current.id ? ' aria-current="page"' : ''}>${escapeText(label)}</a>`;
  const sectionLabel = section => {
    const landing = emitted.get(section.landingMaterialId);
    const status = section.kind === 'service' ? 'Служебный пункт источника; локально недоступен' : 'Ещё не перенесено';
    return landing ? link(landing, section.title) : `<span class="section-directory__pending">${escapeText(section.title)} <span class="section-directory__status">— ${status}</span></span>`;
  };
  const subtree = section => `<li>${sectionLabel(section)}${graph.children.get(section.id).length ? `<ul>${graph.children.get(section.id).map(subtree).join('')}</ul>` : ''}</li>`;
  const primary = PRIORITIES.map(id => `        <li>${link(emitted.get(id),emitted.get(id).title,'site-navigation__link')}</li>`).join('\n');
  const directory = `<nav class="section-directory container" aria-label="Направления и разделы"><details><summary>Все направления и разделы</summary><p class="section-directory__notice">Структура переноса по обследованным источникам. Неготовые разделы указаны без ссылок; это не подтверждение полноты сайта.</p><div class="section-directory__groups">${graph.roots.map(root => `<section class="section-directory__direction"><h2>${sectionLabel(root)}</h2>${graph.children.get(root.id).length ? `<details class="section-directory__branch"><summary>Учтённые подразделы (${graph.children.get(root.id).length})</summary><ul>${graph.children.get(root.id).map(subtree).join('')}</ul></details>` : ''}</section>`).join('')}</div></details></nav>`;
  const own = graph.sections.get(current.sectionId);
  const path = [...graph.ancestors.get(own.id).map(id => graph.sections.get(id)),own];
  const crumbs = []; const used = new Set([current.id]);
  const home = emitted.get('home');
  if(current.id !== home.id) { crumbs.push(`<li>${link(home,'Главная')}</li>`); used.add(home.id); }
  for (const section of path) {
    const landing = emitted.get(section.landingMaterialId);
    if(landing && !used.has(landing.id)) { crumbs.push(`<li>${link(landing,section.title)}</li>`); used.add(landing.id); }
    else if(!landing) crumbs.push(`<li><span>${escapeText(section.title)}</span></li>`);
  }
  const breadcrumbs = crumbs.length ? `<nav class="breadcrumbs" aria-label="Хлебные крошки"><ol>${crumbs.join('')}<li aria-current="page">${escapeText(current.title)}</li></ol></nav>` : '';
  const nearest = [...path].reverse().map(s => emitted.get(s.landingMaterialId)).find(m => m && m.id !== current.id);
  const parentLink = nearest ? `<p class="section-parent">${link(nearest,`К разделу «${nearest.title}»`)}</p>` : '';
  const branch = graph.children.get(own.id).length ? own : graph.sections.get(own.parentId) ?? own;
  const context = graph.children.get(branch.id).length ? `<nav class="section-context" aria-label="Содержание раздела"><details><summary>Содержание раздела «${escapeText(branch.title)}»</summary><ul>${graph.children.get(branch.id).map(subtree).join('')}</ul></details></nav>` : '';
  return { primary, directory, breadcrumbs, parentLink, context };
}
