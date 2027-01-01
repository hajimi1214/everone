import {parseWholeWif, planManualPickEdit, replaceTreadling, replaceLiftplan, replaceTieupAction} from './whole-wif.mjs';
import {createDrawdownPngDataUrl} from './candidate-drawdown.mjs';
import {scanWholeDraft, scanWholeDraftProfile, compareWholeDraft, compareWholeDraftProfile, summarizeFloatProfile} from './whole-analysis.mjs';
import {compareFloatChanges} from './float-changes.mjs';
import {suggestTreadlingRepair} from './whole-repair.mjs';
import {suggestLiftplanRepair} from './whole-liftplan-repair.mjs';
import {readWifColors} from './source-colors.mjs';
import {createCandidateReview, createFullReview, readCandidateReviewDrawdowns} from './full-review.mjs';
import {findTargetRepairs} from './target-repair.mjs';
import {convertToLiftplan} from './liftplan-export.mjs';
import {exportAdaCadStructure} from './adacad-preflight.mjs';
import {appendAdaCadProjectDraft, createAdaCadProjectExport} from './adacad-project-export.mjs';
import {createWifHandoffReview} from './handoff-review.mjs';
import {validateProtectedRegions, countProtectedChanges} from './protected-regions.mjs';
import {solveTreadlingSequence, solveStrictTreadlingSequenceProfile} from './sequence-repair.mjs';
import {solveLiftplanSequence, solveStrictLiftplanSequence, solveStrictLiftplanSequenceProfile} from './liftplan-sequence.mjs';
import {createPickSheet, createTreadlePickSheet} from './pick-sheet.mjs';
import {improveWholeDraft, replayRepairRound} from './iterative-repair.mjs';
import {findMotifMatches} from './motif-matches.mjs';
import {reduceWholeDraftShafts} from './shaft-reduction.mjs';
import {exportOrderedShaftWif, exportReducedShaftWif} from './shaft-reduction-export.mjs';
import {createShaftOrderTrialPackage} from './shaft-order-trial-package.mjs';
import {optimizeReducedShaftFloats} from './shaft-reduction-float.mjs';
import {solveTreadleReduction} from './treadle-reduction.mjs';
import {exportTreadleReductionWif} from './shaft-reduction-export.mjs';
import {inspectCandidateReview} from './candidate-review.mjs';
import {verifyHandoffReviewRecord} from './handoff-record.mjs';
import {applyHandoffPickPatch} from './handoff-patch.mjs';
import {createTreadlePlanRecord, inspectTreadlePlan, verifyTreadlePlanSource} from './treadle-record.mjs';
import {createTabbyPlan} from './tabby-sequence.mjs';
import {exportTabbyWif} from './tabby-export.mjs';
import {repairMissingPaletteEntries} from './palette-entries-repair.mjs';
import {mergeThreeWayWifHandoff, reviewThreeWayWifHandoff} from './three-way-handoff.mjs';
import {createThreeWayMergeRecord, verifyThreeWayMergeRecord} from './three-way-record.mjs';
import {createThreeWayMergePackage} from './handoff-package.mjs';
import {verifySequenceRecord} from './sequence-record.mjs';
import {readSequenceHandoffPackage} from './sequence-handoff-package.mjs';
import {reconcileBitmapWif} from './bitmap-reconcile.mjs';
import {findDrawdownRepeats, scanWarpRepeatSeam, scanWeftRepeatSeams} from './repeat-seam.mjs';
import {applyWifColorway, paintWifColorRange} from './whole-wif.mjs';

const drawdown = ({columns, rows, cells}) => ({columns, rows, cells});

function assertProtectedUnchanged(before, after, regions) {
  if (!regions.length) return;
  const {count, first} = countProtectedChanges(before, after, regions);
  if (count) {
    throw new RangeError('保护组织块内第 ' + (first.row + 1) + ' 梭、第 ' + (first.column + 1)
      + ' 根经线的交点不可更改，保留原稿。');
  }
}

self.addEventListener('message', ({data}) => {
  try {
    if (data.type === 'apply-wif-colorway') {
      self.postMessage({id: data.id, colorway: applyWifColorway(data.source, data.donor, data.options)});
      return;
    }
    if (data.type === 'paint-wif-color-range') {
      self.postMessage({id: data.id, paintedColor: paintWifColorRange(data.source, data.selection)});
      return;
    }
    if (data.type === 'reconcile-bitmap-wif') {
      self.postMessage({id: data.id, reconciliation: reconcileBitmapWif(data.source, data.reference,
        {allowNewPairs: data.allowNewPairs === true})});
      return;
    }
    if (data.type === 'verify-sequence-record') {
      const workerSelf = self;
      Promise.resolve().then(() => verifySequenceRecord({source: data.source, recordText: data.recordText}))
        .then(replay => {
          const inputModel = replay.inputModel; const model = replay.model;
          const protectedRegions = replay.record.scope.protectedRegions;
          assertProtectedUnchanged(inputModel, model, protectedRegions);
          const analysis = scanWholeDraft(drawdown(model), replay.record.scope.floatLimit);
          const comparison = compareFloatChanges(drawdown(inputModel), drawdown(model), replay.record.scope.floatLimit,
            {includeChangedRows: true});
          if (comparison.changedCellCount !== replay.record.result.minimumChangedCrossings
            || (!replay.sequence.profile && comparison.after.violationCount !== replay.record.result.candidateOverlengthSpans)) {
            throw new Error('求解记录重放与工作台全稿对照不一致。');
          }
          return {verified: true, record: replay.record, candidate: {model, analysis, colors: readWifColors(replay.candidateSource),
            comparison, source: replay.candidateSource, changes: replay.changes, beforePenalty: replay.beforePenalty,
            afterPenalty: replay.afterPenalty, status: 'sequence-record-verified', sequence: replay.sequence}};
        })
        .then(sequenceVerification => workerSelf.postMessage({id: data.id, sequenceVerification}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'verify-sequence-package') {
      const workerSelf = self;
      Promise.resolve().then(async () => {
        const packageData = await readSequenceHandoffPackage(new Uint8Array(data.bytes));
        const {replay, sourceWif, candidateWif} = packageData;
        assertProtectedUnchanged(replay.inputModel, replay.model, replay.record.scope.protectedRegions);
        const limit = replay.record.scope.floatLimit;
        const analysis = scanWholeDraft(drawdown(replay.model), limit);
        const comparison = compareFloatChanges(drawdown(replay.inputModel), drawdown(replay.model), limit,
          {includeChangedRows: true});
        if (replay.candidateSource !== candidateWif || comparison.changedCellCount !== replay.sequence.minimumChangedCells) {
          throw new Error('ZIP 重放候选与工作台全稿比较不同。');
        }
        return {verified: true, sourceWif, candidate: {model: replay.model, analysis,
          colors: readWifColors(candidateWif), comparison, source: candidateWif, changes: replay.changes,
          beforePenalty: replay.beforePenalty, afterPenalty: replay.afterPenalty,
          status: 'sequence-package-verified', sequence: replay.sequence}, record: replay.record};
      }).then(sequencePackage => workerSelf.postMessage({id: data.id, sequencePackage}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (['create-treadle-record', 'verify-treadle-source'].includes(data.type)) {
      const workerSelf = self;
      Promise.resolve().then(async () => data.type === 'create-treadle-record'
        ? {record: await createTreadlePlanRecord(data)}
        : {verification: await verifyTreadlePlanSource(data)})
        .then(result => workerSelf.postMessage({id: data.id, ...result}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'candidate-review') {
      const workerSelf = self;
      Promise.resolve().then(() => inspectCandidateReview(data))
        .then(result => workerSelf.postMessage({id: data.id, ...result}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'verify-handoff-record') {
      const workerSelf = self;
      Promise.resolve().then(() => verifyHandoffReviewRecord(data))
        .then(result => workerSelf.postMessage({id: data.id, ...result}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'create-three-way-handoff-record') {
      const workerSelf = self;
      Promise.resolve().then(() => createThreeWayMergeRecord({baseWif: data.baseSource,
        localWif: data.localSource, returnedWif: data.returnedSource,
        returnedConflictRows: data.returnedConflictRows, returnedSections: data.returnedSections,
        lockedPicks: data.lockedPicks,
        protectedRegions: data.protectedRegions, floatLimit: data.limit,
        returnedInsertionIndex: data.returnedInsertionIndex ?? null,
        returnedDeletionIndex: data.returnedDeletionIndex ?? null, returnedTreadleMap: data.returnedTreadleMap}))
        .then(({record}) => workerSelf.postMessage({id: data.id, record}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'verify-three-way-handoff-record') {
      const workerSelf = self;
      Promise.resolve().then(() => verifyThreeWayMergeRecord(data))
        .then(result => workerSelf.postMessage({id: data.id, ...result}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'create-three-way-handoff-package') {
      const workerSelf = self;
      Promise.resolve().then(() => createThreeWayMergePackage({baseWif: data.baseSource,
        localWif: data.localSource, returnedWif: data.returnedSource, recordText: data.recordText}))
        .then(archive => workerSelf.postMessage({id: data.id, archive}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'inspect-received-three-way-candidate') {
      if (typeof data.source !== 'string' || typeof data.candidateSource !== 'string') {
        throw new TypeError('交接候选 WIF 须为字符串。');
      }
      const local = parseWholeWif(data.source);
      const candidateSource = data.candidateSource;
      let structuralPickChange = null;
      if (data.structuralMerge) {
        const merge = data.structuralMerge;
        if (Number.isSafeInteger(merge.returnedInsertedPick) === Number.isSafeInteger(merge.returnedDeletedPick)) {
          throw new RangeError('结构变更审计必须恰含一个明确的插入或删除梭号。');
        }
        structuralPickChange = Number.isSafeInteger(merge.returnedInsertedPick)
          ? {kind: 'insertion', pick: merge.returnedInsertedPick - 1}
          : {kind: 'deletion', pick: merge.returnedDeletedPick - 1};
        const replay = mergeThreeWayWifHandoff({baseWif: merge.baseSource, localWif: data.source,
          returnedWif: merge.returnedSource, returnedConflictRows: merge.returnedConflictRows,
          returnedSections: merge.returnedSections, lockedPicks: data.lockedPicks,
          protectedRegions: data.protectedRegions, floatLimit: data.limit,
          returnedInsertionIndex: merge.returnedInsertedPick === null ? null : merge.returnedInsertedPick - 1,
          returnedDeletionIndex: merge.returnedDeletedPick === null ? null : merge.returnedDeletedPick - 1});
        if (replay.source !== data.candidateSource || replay.rows !== data.structuralMerge.rows) {
          throw new RangeError('结构变更交接候选未能用当前保护范围与审计映射重放。');
        }
      }
      const candidate = parseWholeWif(candidateSource);
      if (local.columns !== candidate.columns || local.mode !== candidate.mode
        || local.shafts !== candidate.shafts || local.treadles !== candidate.treadles
        || local.risingShed !== candidate.risingShed
        || JSON.stringify(local.threading) !== JSON.stringify(candidate.threading)
        || JSON.stringify(local.tieup) !== JSON.stringify(candidate.tieup)) {
        throw new RangeError('接收候选与当前本机稿的编号结构或动作表示不同；未载入。');
      }
      if (!structuralPickChange) {
        if (local.rows !== candidate.rows) throw new RangeError('普通交接候选的梭数变化缺少结构映射。');
        for (const row of data.lockedPicks) {
          if (JSON.stringify(local.treadling?.[row] ?? null) !== JSON.stringify(candidate.treadling?.[row] ?? null)
            || JSON.stringify(local.liftplan?.[row] ?? null) !== JSON.stringify(candidate.liftplan?.[row] ?? null)) {
            throw new RangeError('交接候选会改变本机保护的第 ' + (row + 1) + ' 梭；未载入。');
          }
        }
        assertProtectedUnchanged(local, candidate, validateProtectedRegions(data.protectedRegions,
          local.columns, local.rows));
      } else if (structuralPickChange.kind !== 'insertion' && structuralPickChange.kind !== 'deletion') {
        throw new RangeError('接收包中的梭序变更类型无效。');
      }
      const beforeAnalysis = structuralPickChange ? scanWholeDraft(drawdown(local), data.limit) : null;
      const afterAnalysis = structuralPickChange ? scanWholeDraft(drawdown(candidate), data.limit) : null;
      const comparison = structuralPickChange ? {before: beforeAnalysis, after: afterAnalysis, floatChanges: null}
        : compareWholeDraft(drawdown(local), drawdown(candidate), data.limit, {includeChangedRows: true});
      const beforePenalty = analysis => analysis.violations.reduce((sum, violation) => sum + violation.length - data.limit, 0);
      const beforeActions = local.mode === 'liftplan' ? local.liftplan : local.treadling;
      const afterActions = candidate.mode === 'liftplan' ? candidate.liftplan : candidate.treadling;
      const changes = [];
      if (structuralPickChange) {
        for (let row = 0; row < candidate.rows; row += 1) {
          const localRow = structuralPickChange.kind === 'insertion' ? row - Number(row > structuralPickChange.pick)
            : row + Number(row >= structuralPickChange.pick);
          const inserted = structuralPickChange.kind === 'insertion' && row === structuralPickChange.pick;
          const before = inserted ? [] : beforeActions[localRow]; const after = afterActions[row];
          if (!inserted && JSON.stringify(before) === JSON.stringify(after)) continue;
          changes.push({row, ...(inserted ? {inserted: true} : {before: [...before]}), after: [...after],
            changedCells: inserted ? candidate.columns : candidate.cells
              .slice(row * candidate.columns, (row + 1) * candidate.columns)
              .filter((value, column) => value !== local.cells[localRow * local.columns + column]).length});
        }
        if (structuralPickChange.kind === 'deletion') {
          const base = parseWholeWif(data.structuralMerge.baseSource);
          const removedRow = structuralPickChange.pick;
          const originalActions = base.mode === 'liftplan' ? base.liftplan : base.treadling;
          changes.push({row: Math.min(removedRow, candidate.rows - 1), before: [...originalActions[removedRow]],
            after: [], deleted: true, changedCells: candidate.columns});
        }
      } else {
        for (let row = 0; row < local.rows; row += 1) {
          const before = beforeActions[row]; const after = afterActions[row];
          if (JSON.stringify(before) === JSON.stringify(after)) continue;
          changes.push({row, before: [...before], after: [...after], changedCells: candidate.cells
            .slice(row * local.columns, (row + 1) * local.columns)
            .filter((value, column) => value !== local.cells[row * local.columns + column]).length});
        }
      }
      if (structuralPickChange) {
        comparison.changedRowCount = changes.length;
        comparison.changedCellCount = changes.reduce((sum, change) => sum + change.changedCells, 0);
      }
      const analysis = scanWholeDraft(drawdown(candidate), data.limit);
      const source = data.candidateSource;
      self.postMessage({id: data.id, candidate: {source: candidateSource, model: candidate, analysis, comparison, changes,
        beforePenalty: beforePenalty(comparison.before), afterPenalty: beforePenalty(comparison.after),
        ...(structuralPickChange ? {structuralPickChange} : {}), status: 'imported-review'}});
      return;
    }
    if (data.type === 'normalize-handoff-shafts') {
      const current = parseWholeWif(data.source);
      const returned = parseWholeWif(data.returnedSource);
      if (current.columns !== returned.columns || current.rows !== returned.rows) {
        throw new RangeError('回导稿与当前稿尺寸不同；综号映射不做裁切或尺寸对齐。');
      }
      if (current.shafts !== returned.shafts) throw new RangeError('两稿声明综片数量不同；不能用置换映射猜测补综或并综。');
      const normalized = exportOrderedShaftWif(data.returnedSource, data.shaftOrder, {forHandoff: true});
      if (normalized.columns !== returned.columns || normalized.rows !== returned.rows
        || normalized.shafts !== returned.shafts || normalized.cells.length !== returned.cells.length
        || normalized.cells.some((cell, index) => cell !== returned.cells[index])) {
        throw new Error('显式综号重排改变了回导稿交点或尺寸；未生成归一结果。');
      }
      const handoff = createWifHandoffReview(data.source, normalized.source, data.limit ?? 3,
        {returnedShaftOrder: normalized.sourceShaftOrder, floatProfile: data.floatProfile});
      self.postMessage({id: data.id, handoff, handoffShaftNormalization: {source: normalized.source,
        sourceShaftOrder: [...normalized.sourceShaftOrder]}});
      return;
    }
    if (data.type === 'merge-handoff-picks' || data.type === 'select-candidate-picks') {
      const selectingCandidate = data.type === 'select-candidate-picks';
      const model = parseWholeWif(data.source);
      const regions = validateProtectedRegions(data.protectedRegions === undefined ? [] : data.protectedRegions,
        model.columns, model.rows);
      if (!Array.isArray(data.lockedPicks) || Object.keys(data.lockedPicks).length !== data.lockedPicks.length
        || data.lockedPicks.some(row => !Number.isSafeInteger(row)
        || row < 0 || row >= model.rows) || new Set(data.lockedPicks).size !== data.lockedPicks.length) {
        throw new RangeError('保护梭列表无效。');
      }
      if (!Array.isArray(data.rows) || Object.keys(data.rows).length !== data.rows.length
        || data.rows.some(row => !Number.isSafeInteger(row) || row < 0 || row >= model.rows)) {
        throw new RangeError(selectingCandidate ? '候选选择梭号无效。' : '选择性回导梭号无效。');
      }
      if (data.rows.some(row => data.lockedPicks.includes(row))) {
        throw new RangeError((selectingCandidate ? '候选选择' : '选择性回导') + '不能修改已保护的梭。');
      }
      const patch = applyHandoffPickPatch(data.source, selectingCandidate ? data.candidateSource : data.returnedSource, data.rows);
      const merged = parseWholeWif(patch.source);
      assertProtectedUnchanged(model, merged, regions);
      if (selectingCandidate) {
        const limit = data.limit ?? 3;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new RangeError('浮长须为 1–64 格。');
        const comparison = compareFloatChanges(drawdown(model), drawdown(merged), limit, {includeChangedRows: true});
        const beforeActions = model.mode === 'liftplan' ? model.liftplan : model.treadling;
        const afterActions = merged.mode === 'liftplan' ? merged.liftplan : merged.treadling;
        const changes = patch.rows.map(row => ({row, before: beforeActions[row], after: afterActions[row],
          changedCells: merged.cells.slice(row * model.columns, (row + 1) * model.columns)
            .filter((value, column) => value !== model.cells[row * model.columns + column]).length}));
        const penalty = scan => scan.violations.reduce((sum, span) => sum + span.length - limit, 0);
        const profile = data.floatProfile === undefined ? null
          : compareWholeDraftProfile(drawdown(model), drawdown(merged), data.floatProfile);
        self.postMessage({id: data.id, candidate: {source: patch.source, model: merged, analysis: comparison.after,
          changes, comparison, beforePenalty: penalty(comparison.before), afterPenalty: penalty(comparison.after),
          ...(profile ? {floatProfile: {limits: profile.limits, before: summarizeFloatProfile(profile.before),
            after: summarizeFloatProfile(profile.after)}} : {}),
          status: 'selected-candidate'}});
        return;
      }
      self.postMessage({id: data.id, handoffPatch: patch});
      return;
    }
    if (data.type === 'reduce-treadles') {
      const model = parseWholeWif(data.source);
      const plan = solveTreadleReduction(model, {maxTreadles: data.maxTreadles, maxPressed: data.maxPressed});
      if (plan.status !== 'feasible') { self.postMessage({id: data.id, treadleReduction: plan}); return; }
      const converted = exportTreadleReductionWif(data.source, plan);
      const checked = parseWholeWif(converted.source);
      if (checked.columns !== model.columns || checked.rows !== model.rows || checked.shafts !== model.shafts
        || checked.risingShed !== model.risingShed || checked.cells.some((value, index) => value !== model.cells[index])
        || checked.effectiveLiftplan.some((pick, row) => pick.length !== model.effectiveLiftplan[row].length
          || pick.some(shaft => !model.effectiveLiftplan[row].includes(shaft)))) {
        throw new Error('新系综和踏序未能逐格重建完整原稿；当前稿不变。');
      }
      self.postMessage({id: data.id, treadleReduction: {...plan, source: converted.source,
        shaftCount: checked.shafts, actualTreadles: checked.treadles, columns: checked.columns, rows: checked.rows,
        risingShed: checked.risingShed}});
      return;
    }
    if (data.type === 'reduce-shafts') {
      const model = parseWholeWif(data.source); const limit = data.limit ?? 3;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new RangeError('浮长须为 1–64 格。');
      const protectedRegions = validateProtectedRegions(data.protectedRegions ?? [], model.columns, model.rows);
      const reduction = reduceWholeDraftShafts(data.source, data.targetShafts,
        {lockedPicks: data.lockedPicks ?? [], protectedRegions});
      if (reduction.status !== 'optimal') { self.postMessage({id: data.id, reduction}); return; }
      const converted = exportReducedShaftWif(data.source, reduction);
      const reducedModel = parseWholeWif(converted.source);
      assertProtectedUnchanged(model, reducedModel, protectedRegions);
      const comparison = compareFloatChanges(drawdown(model), drawdown(reducedModel), limit);
      if (comparison.changedCellCount !== reduction.minimumChangedCells || comparison.changedRowCount !== reduction.changedPicks) {
        throw new Error('重新穿综的逐格复算与最少改格数不一致，当前稿不变。');
      }
      self.postMessage({id: data.id, reduction: {...reduction, source: converted.source, model: reducedModel,
        analysis: comparison.after, comparison, colors: readWifColors(converted.source)}});
      return;
    }
    if (data.type === 'reduce-shafts-float') {
      const model = parseWholeWif(data.source); const limit = data.limit ?? 3;
      const protectedRegions = validateProtectedRegions(data.protectedRegions ?? [], model.columns, model.rows);
      const optimized = optimizeReducedShaftFloats(data.source, data.reduction, limit,
        {lockedPicks: data.lockedPicks ?? [], protectedRegions, allowPlainWeave: data.allowPlainWeave ?? false});
      if (optimized.status !== 'optimal') {
        self.postMessage({id: data.id, reduction: {...optimized, sourceShafts: [...data.reduction.sourceShafts],
          shaftGroups: data.reduction.shaftGroups.map(group => ({...group}))}}); return;
      }
      const converted = exportReducedShaftWif(data.source, optimized);
      const reducedModel = parseWholeWif(converted.source);
      assertProtectedUnchanged(model, reducedModel, protectedRegions);
      const comparison = compareFloatChanges(drawdown(model), drawdown(reducedModel), limit);
      if (comparison.changedCellCount !== optimized.minimumChangedCells || comparison.changedRowCount !== optimized.changedPicks
        || comparison.after.violationCount !== optimized.minimumPenalty) throw new Error('按 F 重选的逐格复算与精确结果不一致，当前稿不变。');
      self.postMessage({id: data.id, reduction: {...optimized, source: converted.source, model: reducedModel,
        analysis: comparison.after, comparison, colors: readWifColors(converted.source)}});
      return;
    }
    if (data.type === 'motifs') {
      const model = parseWholeWif(data.source);
      const includeColors = data.includeColors === undefined ? false : data.includeColors;
      self.postMessage({id: data.id, motifs: findMotifMatches(model, data.region,
        {includeColors, colors: includeColors === true ? readWifColors(data.source) : null})});
      return;
    }
    if (data.type === 'handoff') {
      self.postMessage({id: data.id, handoff: createWifHandoffReview(data.source, data.returnedSource, data.limit ?? 3,
        {floatProfile: data.floatProfile, returnedShaftOrder: data.returnedShaftOrder ?? null})});
      return;
    }
    if (data.type === 'review-three-way-handoff') {
      self.postMessage({id: data.id, handoffMergeReview: reviewThreeWayWifHandoff(
        data.baseSource, data.localSource, data.returnedSource,
        {returnedInsertionIndex: data.returnedInsertionIndex ?? null,
          returnedDeletionIndex: data.returnedDeletionIndex ?? null, returnedTreadleMap: data.returnedTreadleMap})});
      return;
    }
    if (data.type === 'merge-three-way-handoff') {
      const result = mergeThreeWayWifHandoff({baseWif: data.baseSource, localWif: data.localSource,
        returnedWif: data.returnedSource, returnedConflictRows: data.returnedConflictRows,
        returnedSections: data.returnedSections, lockedPicks: data.lockedPicks,
        protectedRegions: data.protectedRegions, floatLimit: data.limit ?? 3,
        returnedInsertionIndex: data.returnedInsertionIndex ?? null,
        returnedDeletionIndex: data.returnedDeletionIndex ?? null, returnedTreadleMap: data.returnedTreadleMap});
      const drafts = [data.localSource, data.returnedSource, result.source].map(source => parseWholeWif(source));
      const metrics = drafts.map(model => {
        const analysis = scanWholeDraft(drawdown(model), data.limit ?? 3);
        const excessLengthSum = analysis.violations.reduce((sum, violation) => sum + violation.length - (data.limit ?? 3), 0);
        return {violationCount: analysis.violationCount, excessLengthSum,
          longestWarp: analysis.longestWarp, longestWeft: analysis.longestWeft,
          warpViolationCount: analysis.violations.filter(violation => violation.axis === 'warp').length,
          weftViolationCount: analysis.violations.filter(violation => violation.axis === 'weft').length,
          valid: analysis.valid};
      });
      self.postMessage({id: data.id, handoffMerge: result,
        handoffMergeMetrics: {local: metrics[0], returned: metrics[1], merged: metrics[2]}});
      return;
    }
    if (data.type === 'repair-handoff-palette-entries') {
      self.postMessage({id: data.id, paletteEntriesRepair: repairMissingPaletteEntries(data.returnedSource)});
      return;
    }
    if (data.type === 'liftplan-export') {
      self.postMessage({id: data.id, converted: convertToLiftplan(data.source)});
      return;
    }
    if (data.type === 'adacad-structure-export') {
      self.postMessage({id: data.id, adacadStructure: exportAdaCadStructure(data.source)});
      return;
    }
    if (data.type === 'adacad-project-export') {
      self.postMessage({id: data.id, adacadProject: createAdaCadProjectExport(data.source,
        data.includeDrawdown === true ? {includeDrawdown: true} : {})});
      return;
    }
    if (data.type === 'adacad-project-append') {
      self.postMessage({id: data.id, adacadProject: appendAdaCadProjectDraft(data.baseSource, data.source,
        data.includeDrawdown === true ? {includeDrawdown: true} : {})});
      return;
    }
    if (data.type === 'shaft-order-export') {
      const converted = exportOrderedShaftWif(data.source, data.shaftOrder);
      self.postMessage({id: data.id, shaftOrderExport: converted});
      return;
    }
    if (data.type === 'shaft-order-trial-package') {
      const workerSelf = self;
      Promise.resolve().then(() => createShaftOrderTrialPackage({sourceWif: data.source}))
        .then(archive => workerSelf.postMessage({id: data.id, shaftOrderTrialPackage: archive}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'pick-sheet') {
      self.postMessage({id: data.id, sheet: createPickSheet(data.source, data.limit ?? 3,
        data.shaftOrder === undefined ? {} : {shaftOrder: data.shaftOrder})});
      return;
    }
    if (data.type === 'treadle-sheet') {
      self.postMessage({id: data.id, sheet: createTreadlePickSheet(data.source, data.configuration, data.limit ?? 3)});
      return;
    }
    if (data.type === 'tabby-plan') {
      self.postMessage({id: data.id, tabby: createTabbyPlan(data.source, {...data.options, limit: data.limit ?? 3})});
      return;
    }
    if (data.type === 'tabby-export') {
      const tabbyWif = exportTabbyWif(data.source, {...data.options, limit: data.limit ?? 3});
      self.postMessage({id: data.id, tabbyWif: {source: tabbyWif.source, totalRows: tabbyWif.totalRows,
        insertedRows: tabbyWif.insertedRows, columns: tabbyWif.columns, mode: tabbyWif.mode,
        cells: tabbyWif.plan.cells, sourceRows: tabbyWif.sourceRows}});
      return;
    }
    if (data.type === 'review') {
      self.postMessage({id: data.id, review: createFullReview(data.project, data.name)});
      return;
    }
    if (data.type === 'candidate-sheet') {
      const workerSelf = self;
      Promise.resolve().then(async () => {
        const parsedDrawdowns = readCandidateReviewDrawdowns(data.project);
        const [currentPng, candidatePng] = await Promise.all([
          createDrawdownPngDataUrl({columns: parsedDrawdowns.current.columns, rows: parsedDrawdowns.current.rows,
            cells: parsedDrawdowns.current.cells}),
          createDrawdownPngDataUrl({columns: parsedDrawdowns.candidate.columns, rows: parsedDrawdowns.candidate.rows,
            cells: parsedDrawdowns.candidate.cells})
        ]);
        return createCandidateReview(data.project, data.name, data.identity, {currentPng, candidatePng}, parsedDrawdowns);
      }).then(review => workerSelf.postMessage({id: data.id, review}))
        .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
      return;
    }
    if (data.type === 'repeat-discovery') {
      const current = parseWholeWif(data.source);
      self.postMessage({id: data.id, repeats: findDrawdownRepeats(drawdown(current))});
      return;
    }
    if (data.type === 'repeat-seam') {
      const current = parseWholeWif(data.source);
      const scan = data.options.direction === 'warp-block' ? scanWeftRepeatSeams : scanWarpRepeatSeam;
      const before = scan(drawdown(current), data.options);
      let after = null;
      if (data.candidateSource) {
        const candidate = parseWholeWif(data.candidateSource);
        if (candidate.columns !== current.columns || candidate.rows !== current.rows) {
          throw new RangeError('接缝对照要求当前稿与候选的经梭数相同。');
        }
        after = scan(drawdown(candidate), data.options);
      }
      self.postMessage({id: data.id, before, after});
      return;
    }
    if (data.type === 'profile') {
      const model = parseWholeWif(data.source);
      const before = scanWholeDraftProfile(drawdown(model), data.profile);
      let after = null;
      if (data.candidateSource) {
        const candidate = parseWholeWif(data.candidateSource);
        if (candidate.columns !== model.columns || candidate.rows !== model.rows) throw new RangeError('阈值剖面对照稿尺寸不一致。');
        after = scanWholeDraftProfile(drawdown(candidate), data.profile);
      }
      self.postMessage({id: data.id, profile: {limits: {...data.profile}, before, after}});
      return;
    }
    if (!['load', 'analyze', 'repair', 'edit', 'tieup-edit', 'target', 'sequence', 'improve', 'repair-round'].includes(data.type)) throw new RangeError('未知的全稿操作。');
    const model = parseWholeWif(data.source);
    const colors = readWifColors(data.source);
    const limit = data.limit ?? 3;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new RangeError('浮长须为 1–64 格。');
    const protectedRegions = validateProtectedRegions(data.protectedRegions === undefined ? [] : data.protectedRegions,
      model.columns, model.rows);
    const analysis = scanWholeDraft(drawdown(model), limit);
    if (data.type === 'target') {
      const targetSearch = findTargetRepairs(model, analysis, data.target, {startPick: data.startPick,
        endPick: data.endPick, lockedPicks: data.lockedPicks, protectedRegions});
      self.postMessage({id: data.id, targetSearch});
      return;
    }
    if (data.type === 'load' || data.type === 'analyze') {
      if (data.type === 'load' && Object.hasOwn(data, 'treadlePlan')) {
        const workerSelf = self;
        Promise.resolve().then(async () => {
          const treadleDelivery = await inspectTreadlePlan({currentWif: data.treadlePlanWif ?? data.source, record: data.treadlePlan});
          if (data.treadleSourceWif === undefined) return {treadleDelivery};
          const verification = await verifyTreadlePlanSource({currentWif: data.treadlePlanWif ?? data.source,
            sourceWif: data.treadleSourceWif, record: data.treadlePlan});
          return {treadleDelivery: {...treadleDelivery, verification}};
        })
          .then(({treadleDelivery}) => workerSelf.postMessage({id: data.id, model, analysis, colors, treadleDelivery}))
          .catch(error => workerSelf.postMessage({id: data.id, error: error.message}));
        return;
      }
      self.postMessage({id: data.id, model, analysis, colors});
      return;
    }
    const lockedPicks = data.lockedPicks ?? [];
    const hasCellBudget = Object.hasOwn(data, 'maxChangedCells');
    const hasProfile = Object.hasOwn(data, 'strictProfile');
    if (hasProfile && (data.type !== 'sequence' || !['liftplan', 'tieup', 'both'].includes(model.mode)
      || data.requireZeroPenalty !== true)) {
      throw new RangeError('四类浮长求解仅用于原生踏板或提综的严格模式。');
    }
    if (Object.hasOwn(data, 'preservePeriod') && (!hasProfile || !['tieup', 'both'].includes(model.mode)
      || !Number.isSafeInteger(data.preservePeriod))) {
      throw new TypeError('保留逐梭循环只用于原生踏板的四类严格求解。');
    }
    if (Object.hasOwn(data, 'requireZeroPenalty') && typeof data.requireZeroPenalty !== 'boolean') {
      throw new TypeError('严格双向上限须为布尔值。');
    }
    if (hasCellBudget && (data.type !== 'sequence' || model.mode !== 'liftplan' && !hasProfile)) {
      throw new RangeError('普通硬改格上限只用于单一原生提综；原生踏板请在四类严格求解中设置专用上限。');
    }
    if (!Array.isArray(lockedPicks) || Object.keys(lockedPicks).length !== lockedPicks.length
      || lockedPicks.some(row => !Number.isSafeInteger(row) || row < 0 || row >= model.rows)
      || new Set(lockedPicks).size !== lockedPicks.length) throw new RangeError('保护梭列表无效。');
    let result;
    const lifting = model.mode === 'liftplan';
    const replace = lifting ? replaceLiftplan : replaceTreadling;
    const actions = lifting ? model.liftplan : model.treadling;
    if (data.type === 'tieup-edit') {
      if (model.tieup === null || model.treadling === null || !Number.isSafeInteger(data.treadle)
        || data.treadle < 1 || data.treadle > model.treadles) throw new RangeError('需要有效的原生踏法与踏板编号。');
      const editedSource = replaceTieupAction(data.source, data.treadle, data.shafts);
      if (editedSource === data.source) throw new RangeError('该踏板的系综与当前稿一致，没有可预览的改动。');
      const edited = parseWholeWif(editedSource);
      assertProtectedUnchanged(model, edited, protectedRegions);
      const changedRows = Array.from({length: model.rows}, (_unused, row) => row).filter(row =>
        model.cells.slice(row * model.columns, (row + 1) * model.columns)
          .some((value, column) => value !== edited.cells[row * model.columns + column]));
      if (!changedRows.length) throw new RangeError('所选综片未改变任何现有交点；请确认综片编号或使用零动作兼容副本。');
      const lockedChangedRow = changedRows.find(row => lockedPicks.includes(row));
      if (lockedChangedRow !== undefined) throw new RangeError('新系综会改变已保护的第 ' + (lockedChangedRow + 1) + ' 梭；未生成候选。');
      const changedCells = row => edited.cells.slice(row * model.columns, (row + 1) * model.columns)
        .filter((value, column) => value !== model.cells[row * model.columns + column]).length;
      const editedAnalysis = scanWholeDraft(drawdown(edited), limit);
      const penalty = scan => scan.violations.reduce((sum, span) => sum + span.length - limit, 0);
      result = {status: 'tieup-manual', tieup: edited.tieup, treadling: edited.treadling, liftplan: edited.liftplan,
        cells: edited.cells, beforePenalty: penalty(analysis), afterPenalty: penalty(editedAnalysis),
        source: editedSource, tieupChanges: [{treadle: data.treadle, before: model.tieup[data.treadle - 1],
          after: edited.tieup[data.treadle - 1]}],
        changes: changedRows.map(row => ({row, before: model.effectiveLiftplan[row],
          after: edited.effectiveLiftplan[row], changedCells: changedCells(row)}))};
    } else if (data.type === 'edit') {
      if (!['tieup', 'both', 'liftplan'].includes(model.mode)) throw new RangeError('手工编辑需要原生踏法或提综表示。');
      const {rows, repeat} = planManualPickEdit(model, data);
      const lockedRow = rows.find(row => lockedPicks.includes(row));
      if (lockedRow !== undefined) throw new RangeError(lockedRow === data.row ? '这梭已保护，请先解除保护。'
        : '第 ' + (lockedRow + 1) + ' 梭已保护，不能联动编辑。');
      const picks = [...actions];
      for (const row of rows) picks[row] = data.picks;
      const source = replace(data.source, picks);
      const edited = parseWholeWif(source);
      assertProtectedUnchanged(model, edited, protectedRegions);
      const editedActions = lifting ? edited.liftplan : edited.treadling;
      const changes = source === data.source ? [] : rows.map(row => ({row, before: actions[row], after: editedActions[row],
        changedCells: edited.cells.slice(row * model.columns, (row + 1) * model.columns)
          .filter((value, column) => value !== model.cells[row * model.columns + column]).length}));
      const comparison = compareFloatChanges(drawdown(model), drawdown(edited), limit, {includeChangedRows: true});
      const penalty = scan => scan.violations.reduce((sum, span) => sum + span.length - limit, 0);
      self.postMessage({id: data.id, model, analysis, colors, candidate: {model: edited, analysis: comparison.after,
        comparison, source, changes, beforePenalty: penalty(comparison.before), afterPenalty: penalty(comparison.after),
        status: 'manual', ...(repeat ? {repeat} : {})}});
      return;
    } else if (data.type === 'repair-round') result = replayRepairRound(data.source, limit, data.iterative, data.round,
      {startPick: data.startPick, endPick: data.endPick, lockedPicks, protectedRegions});
    else if (data.type === 'improve') result = improveWholeDraft(data.source, limit, {startPick: data.startPick,
      endPick: data.endPick, lockedPicks, protectedRegions, maxRounds: data.maxRounds ?? 64,
      allowPlainWeave: data.allowPlainWeave ?? false},
    progress => self.postMessage({id: data.id, progress}));
    else if (data.type === 'sequence') {
      const strictLiftplan = lifting && data.requireZeroPenalty === true && !hasCellBudget;
      const solve = hasProfile ? lifting ? solveStrictLiftplanSequenceProfile : solveStrictTreadlingSequenceProfile
        : strictLiftplan ? solveStrictLiftplanSequence : lifting ? solveLiftplanSequence : solveTreadlingSequence;
      result = solve(data.source, hasProfile ? data.strictProfile : limit, {startPick: data.startPick, endPick: data.endPick, lockedPicks, protectedRegions,
        ...(lifting && data.actionDomain ? {actionDomain: data.actionDomain} : {}),
        ...(hasCellBudget ? {maxChangedCells: data.maxChangedCells} : {}),
        ...(Object.hasOwn(data, 'preservePeriod') ? {preservePeriod: data.preservePeriod} : {})});
      if (hasProfile && ['sequence-infeasible', 'sequence-over-budget'].includes(result.status)) {
        const profile = result.sequence.profile;
        if ((result.sequence.preservedPickPeriod ?? null) !== (Object.hasOwn(data, 'preservePeriod')
          ? data.preservePeriod : null)) throw new Error('严格求解的保留周期与实际输入不一致；原稿未变。');
        if (hasCellBudget && profile.maxChangedCells !== data.maxChangedCells) {
          throw new Error('四类严格解的改格上限与完整求解结果不一致；原稿未变。');
        }
        self.postMessage({id: data.id, model, analysis, colors, sequenceInfeasible: {
          ...result.sequence, profileInfeasible: result.status === 'sequence-infeasible',
          minimumPenalty: result.sequence.minimumPenalty,
          violationCount: profile.before.violationCount,
          longestWarp: Math.max(profile.before.longest.warpFace, profile.before.longest.warpBack),
          longestWeft: Math.max(profile.before.longest.weftFace, profile.before.longest.weftBack)}});
        return;
      }
      if (strictLiftplan && result.status === 'sequence-infeasible') {
        self.postMessage({id: data.id, model, analysis, colors, sequenceInfeasible: {
          method: 'zero-window-pruned-dp', minimumPenalty: null}});
        return;
      }
    }
    else result = (lifting ? suggestLiftplanRepair : suggestTreadlingRepair)(model, limit, {startPick: data.startPick,
      endPick: data.endPick, maxChanges: data.maxChanges ?? 8, lockedPicks, protectedRegions});
    if (result.status === 'liftplan-only') {
      assertProtectedUnchanged(model, {...drawdown(model), cells: result.cells}, protectedRegions);
      self.postMessage({id: data.id, model, analysis, colors, candidate: result});
      return;
    }
    const source = data.type === 'tieup-edit' ? result.source
      : result.changes.length ? replace(data.source, lifting ? result.liftplan : result.treadling) : data.source;
    const candidateModel = parseWholeWif(source);
    if (candidateModel.columns !== model.columns || candidateModel.rows !== model.rows
      || candidateModel.cells.some((value, index) => value !== result.cells[index])) {
      throw new Error('候选 WIF 重放与计算结果不一致，保留原稿。');
    }
    assertProtectedUnchanged(model, candidateModel, protectedRegions);
    const comparison = compareFloatChanges(drawdown(model), drawdown(candidateModel), limit, {includeChangedRows: true});
    const scalarPenalty = scan => scan.violations.reduce((sum, span) => sum + span.length - limit, 0);
    if (result.iterative) {
      const penalty = scan => scan.violations.reduce((sum, span) => sum + span.length - limit, 0);
      if (result.beforePenalty !== penalty(comparison.before) || result.afterPenalty !== penalty(comparison.after)
        || result.afterPenalty > result.beforePenalty) throw new Error('多轮修补与全稿复算不一致，保留当前稿。');
    }
    if (result.sequence) {
      const penalty = scan => scan.violations.reduce((sum, span) => sum + span.length - limit, 0);
      if (lifting && (result.sequence.mode !== 'liftplan'
        || result.sequence.domain !== (data.actionDomain ?? 'per-pick-single-shaft-toggle')
        || result.sequence.maxTogglesPerPick !== (result.sequence.domain === 'per-pick-single-shaft-toggle' ? 1 : model.shafts))) {
        throw new Error('原生提综整段动作域不一致，保留当前稿。');
      }
      if (hasCellBudget && ((!hasProfile && result.sequence.budgetConstrained !== true)
        || (hasProfile ? result.sequence.profile?.maxChangedCells : result.sequence.maxChangedCells) !== data.maxChangedCells
        || comparison.changedCellCount > data.maxChangedCells)) {
        throw new Error('严格候选的改格上限与完整 WIF 复算不一致，保留当前稿。');
      }
      const profile = result.sequence.profile;
      const checkedProfile = hasProfile && summarizeFloatProfile(scanWholeDraftProfile(drawdown(candidateModel), data.strictProfile));
      if (hasProfile && (!profile || checkedProfile.violationCount !== 0
        || (profile.preservedPickPeriod ?? null) !== (Object.hasOwn(data, 'preservePeriod') ? data.preservePeriod : null)
        || JSON.stringify(checkedProfile) !== JSON.stringify(profile.after))) {
        throw new Error('候选四类浮长与完整 WIF 重扫不一致，保留当前稿。');
      }
      const beforePenalty = hasProfile ? profile.before.penalty : penalty(comparison.before);
      const afterPenalty = hasProfile ? checkedProfile.penalty : penalty(comparison.after);
      if (!result.sequence.complete || !hasProfile && (result.beforePenalty !== beforePenalty
        || result.afterPenalty !== afterPenalty) || result.sequence.minimumPenalty !== afterPenalty
        || result.sequence.minimumChangedCells !== comparison.changedCellCount) {
        throw new Error('整段求解与完整 WIF 复算不一致，保留当前稿。');
      }
      result.sequence.requireZeroPenalty = data.requireZeroPenalty === true;
      if (result.sequence.requireZeroPenalty && result.afterPenalty > 0) {
        self.postMessage({id: data.id, model, analysis, colors, sequenceInfeasible: {
          minimumPenalty: result.afterPenalty, minimumChangedCells: comparison.changedCellCount,
          violationCount: comparison.after.violationCount, violatingCellCount: comparison.after.violatingCellCount,
          longestWarp: comparison.after.longestWarp, longestWeft: comparison.after.longestWeft}});
        return;
      }
    }
    self.postMessage({id: data.id, model, analysis, colors, candidate: {model: candidateModel,
      analysis: comparison.after, comparison, source, changes: result.changes,
      beforePenalty: hasProfile ? scalarPenalty(comparison.before) : result.beforePenalty,
      afterPenalty: hasProfile ? scalarPenalty(comparison.after) : result.afterPenalty, status: result.status,
      ...(result.tieupChanges ? {tieupChanges: result.tieupChanges} : {}),
      ...(result.sequence ? {sequence: result.sequence} : {}),
      ...(result.iterative ? {iterative: result.iterative} : {})}});
  } catch (error) {
    self.postMessage({id: data.id, error: error.message});
  }
});
