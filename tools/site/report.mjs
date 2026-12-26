import assert from 'node:assert/strict';
import { validateRegistry } from './check.mjs';
import { PROJECT_ROOT, assertRuntime } from './prepare.mjs';
import { readBoundedFile } from '../migration/files.mjs';

const countBy=(items,key)=>Object.fromEntries([...new Set(items.map(item=>item[key]))].sort().map(value=>[value,items.filter(item=>item[key]===value).length]));

// Отчёт проверенной структуры/доступности свидетельств, не ещё один build,
// не чтение raw в публичный вывод и не доказательство завершённого переноса.
export function createMigrationReport(registry,{readEvidence}={}){
  assert.equal(typeof readEvidence,'function','report: explicit local evidence reader required');
  const checked=validateRegistry(registry,{mode:'preview',readEvidence});
  const reviewed=registry.materials.filter(m=>m.contentState==='reviewed');
  return{schemaVersion:1,mode:'preview',claim:checked.claim,fullScopeDenominator:null,cutoffAt:registry.snapshot.cutoffAt,
    counts:{sections:registry.sections.length,materials:{total:registry.materials.length,byState:countBy(registry.materials,'contentState'),reviewedFullMainText:reviewed.filter(m=>m.contentExtent==='full').length,reviewedExcerpts:reviewed.filter(m=>m.contentExtent==='excerpt').length},
      addresses:{total:registry.addresses.length,byRelation:countBy(registry.addresses,'relation'),byInclusion:countBy(registry.addresses,'inclusion'),reviewedClassification:registry.addresses.filter(a=>a.classificationState==='reviewed').length},
      captures:{total:registry.captures.length,verifiedBytes:checked.verifiedCaptures,missingEvidence:checked.missingEvidenceIds.length},
      assets:{total:registry.assets.length,byTransferState:countBy(registry.assets,'transferState'),localBytesChecked:checked.assetChecks.byteChecked,verifiedWithoutByteRead:checked.assetChecks.uncheckedVerified},archives:registry.archives.length,archivePages:registry.archivePages.length,archiveEntryObservations:registry.archiveEntries.length,
      uniquePublications:null,uses:{total:registry.uses.length,byTargetKind:countBy(registry.uses,'targetKind'),byState:countBy(registry.uses,'state')}},
    blockers:{openIssues:checked.openIssues,frontierAddresses:checked.frontier,openArchiveBoundaries:registry.archives.filter(a=>a.boundaryState!=='reviewed').length,unreviewedMaterials:registry.materials.length-reviewed.length,excerptMaterials:reviewed.filter(m=>m.contentExtent==='excerpt').length,assetsNotVerified:registry.assets.filter(a=>a.transferState!=='verified'||a.rightsState!=='allowed').length,cutoffNotAgreed:registry.snapshot.cutoffAt===null},
    validation:{registryStructureChecked:true,captureBytesChecked:true,registeredAssetMetadataChecked:true,materialMetadataChecked:true,registeredUseMetadataChecked:true,bodyContentChecked:false,browserChecked:false,releaseAllowed:false},
    limitations:['Полный объём переноса неизвестен; проценты не вычисляются.','Full относится к основному тексту материала, не ко всем вложениям и рубрике.','Архивные вхождения не равны числу уникальных публикаций или событий.','Число Asset относится к уже классифицированным записям, не ко всем файловым ссылкам источника.','Проверка байтов и начальной сигнатуры Asset не заменяет проверку содержания, макросов, вредоносного кода, прав или редакции.','Отчёт не запускает сборку, браузер, сеть, скачивание файлов или публикацию.']};
}

export function parseReportArgs(args){assert.ok(Array.isArray(args)&&args.length===0,'report: no arguments, writes or release flags');return'json';}
if(import.meta.main){
  try{assertRuntime();parseReportArgs(process.argv.slice(2));const read=p=>readBoundedFile(PROJECT_ROOT,p,32*1024*1024);console.log(JSON.stringify(createMigrationReport(JSON.parse(read('src/content/site/registry.json')),{readEvidence:read}),null,2));}
  catch(error){console.error('Migration report failed: '+error.message);process.exitCode=1;}
}
