import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registryFixture } from './registry-fixture.mjs';
import { createMigrationReport, parseReportArgs } from '../../tools/site/report.mjs';
function fixture(){const f=registryFixture();return{...f,report:()=>createMigrationReport(f.registry,{readEvidence:p=>readFileSync(join(f.projectRoot,p))})};}
test('report: separate counts and unknown total, no raw/labels, no inferred UI or complete release',()=>{
  const f=fixture(),before=JSON.stringify(f.registry),r=f.report();assert.equal(r.claim,'incomplete');assert.equal(r.fullScopeDenominator,null);
  assert.equal(r.counts.materials.total,5);assert.equal(r.counts.materials.reviewedFullMainText,5);assert.equal(r.counts.captures.verifiedBytes,5);assert.equal(r.counts.archiveEntryObservations,0);
  assert.equal(r.blockers.openArchiveBoundaries,2);assert.ok(r.blockers.frontierAddresses>0);assert.equal(r.validation.bodyContentChecked,false);assert.equal(r.validation.browserChecked,false);
  assert.equal(JSON.stringify(f.registry),before);assert.ok(!JSON.stringify(r).includes('localEvidencePath'));assert.ok(!JSON.stringify(r).includes('originalUrl'));
});
test('report: excerpt never joins full-main-text count; events never become unique publications',()=>{
  const f=fixture();f.registry.materials[0].contentExtent='excerpt';const r=f.report();assert.equal(r.counts.materials.reviewedFullMainText,4);assert.equal(r.counts.materials.reviewedExcerpts,1);assert.equal(r.counts.uniquePublications,null);
});
test('report: missing evidence and forged completeness do not produce a success report',()=>{
  const f=fixture();f.registry.snapshot.claim='complete';assert.throws(f.report,/claim/);
  f.registry.snapshot.claim='incomplete';assert.throws(()=>createMigrationReport(f.registry,{readEvidence:p=>{if(p.startsWith('.migration/'))throw Error('missing fixture snapshot');return readFileSync(join(f.projectRoot,p));}}),/Capture/);
});
test('report CLI: no publishing/overwriting/complete flags',()=>{
  assert.equal(parseReportArgs([]),'json');for(const a of [['--complete'],['--output=dist/index.html'],['--mode=release'],['--publish']])assert.throws(()=>parseReportArgs(a),/report/);
});
