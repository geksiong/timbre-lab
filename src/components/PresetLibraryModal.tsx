import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  Play,
  Square,
  Save,
  Upload,
  Trash2,
  AudioLines,
  Star,
  RotateCcw,
  X,
} from 'lucide-react';
import { GM_FAMILY_TABS } from '../data/gmPresets';
import { PresetCategory, SynthPatch, TuneSequence } from '../engine/types';
import { TunePlaybackState } from '../engine/TunePlayer';

type LibraryTab = 'ethnic' | 'ambient' | 'gm' | 'saved' | 'tunes';

interface PresetLibraryModalProps {
  ethnicPresets: SynthPatch[];
  ambientPresets: SynthPatch[];
  gmPresets: SynthPatch[];
  savedPresets: SynthPatch[];
  tunes: TuneSequence[];
  activePatchId: string;
  activePatchName: string;
  tuneState: TunePlaybackState;
  favoriteIds: string[];
  auditioningPresetId: string | null;
  isDirty: boolean;
  onSelectPatch: (patch: SynthPatch) => void;
  onToggleFavorite: (id: string) => void;
  onAuditionPreset: (patch: SynthPatch) => void;
  onStopAudition: () => void;
  onRevertPatch: () => void;
  onSaveCurrentPatch: (name: string) => void;
  onDeleteSavedPatch: (id: string) => void;
  onImportPatchJson: (jsonText: string) => { ok: boolean; error?: string };
  onPlayTune: (tune: TuneSequence, loadSuggestedPreset?: boolean) => void;
  onStopTune: () => void;
  onOpenSampleAnalyzer?: () => void;
  onClose: () => void;
}

export const PresetLibraryModal: React.FC<PresetLibraryModalProps> = ({
  ethnicPresets,
  ambientPresets,
  gmPresets,
  savedPresets,
  tunes,
  activePatchId,
  activePatchName,
  tuneState,
  favoriteIds,
  auditioningPresetId,
  isDirty,
  onSelectPatch,
  onToggleFavorite,
  onAuditionPreset,
  onStopAudition,
  onRevertPatch,
  onSaveCurrentPatch,
  onDeleteSavedPatch,
  onImportPatchJson,
  onPlayTune,
  onStopTune,
  onOpenSampleAnalyzer,
  onClose,
}) => {
  const [tab, setTab] = useState<LibraryTab>('ethnic');
  const [search, setSearch] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [gmFamily, setGmFamily] = useState<PresetCategory | 'gm-all'>('gm-all');
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const filteredPresets = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list: SynthPatch[] = [];
    if (favoritesOnly && tab !== 'tunes') {
      const seen = new Set<string>();
      for (const p of [...savedPresets, ...ethnicPresets, ...ambientPresets, ...gmPresets]) {
        if (favoriteSet.has(p.id) && !seen.has(p.id)) {
          seen.add(p.id);
          list.push(p);
        }
      }
    } else if (tab === 'ethnic') list = ethnicPresets;
    else if (tab === 'ambient') list = ambientPresets;
    else if (tab === 'gm') {
      list =
        gmFamily === 'gm-all'
          ? gmPresets
          : gmPresets.filter((p) => p.category === gmFamily);
    } else if (tab === 'saved') {
      list = savedPresets;
    }

    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.regionOrFamily || '').toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q)) ||
        (p.gmProgram !== undefined && String(p.gmProgram + 1) === q)
    );
  }, [
    tab,
    search,
    favoritesOnly,
    favoriteSet,
    gmFamily,
    ethnicPresets,
    ambientPresets,
    gmPresets,
    savedPresets,
  ]);

  const filteredTunes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tunes;
    return tunes.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.origin.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [tunes, search]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = onImportPatchJson(String(reader.result || ''));
      if (!res.ok) {
        setImportError(res.error || 'Invalid patch JSON');
      } else {
        setImportError(null);
        onClose();
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
    >
      <div className="w-full max-w-4xl h-[min(86vh,760px)] bg-white dark:bg-[#111622] border border-slate-300 dark:border-slate-700 rounded-xl overflow-hidden shadow-2xl flex flex-col">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Instrument Presets &amp; Tunes
            </h2>
            <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
              <span>Active:</span>
              <span className="font-medium text-slate-900 dark:text-slate-200 truncate max-w-[260px]">
                {activePatchName}
              </span>
              {isDirty && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-700 dark:text-amber-400 font-medium">Edited</span>
                  <button
                    type="button"
                    onClick={onRevertPatch}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/12 border border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 text-[11px] font-semibold transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Revert</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setSaveOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 hover:border-amber-500/70 text-slate-800 dark:text-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Save Patch</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 hover:border-cyan-600/60 dark:hover:border-cyan-400/60 text-slate-800 dark:text-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400" />
              <span>Import JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileUpload}
              className="hidden"
            />

            {onOpenSampleAnalyzer && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSampleAnalyzer();
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold bg-amber-500/12 dark:bg-amber-500/15 border border-amber-500/45 hover:border-amber-500 text-amber-800 dark:text-amber-300 rounded-md transition-colors whitespace-nowrap"
              >
                <AudioLines className="w-3.5 h-3.5" />
                <span>Analyze Sample</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close presets modal"
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-header Filter Bar */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D121C] space-y-2.5 shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Segmented Bank Tabs */}
            <div className="inline-grid grid-cols-5 gap-0.5 p-1 bg-slate-100 dark:bg-[#07090E] rounded-md border border-slate-200 dark:border-slate-800">
              {(
                [
                  { id: 'ethnic', label: `Ethnic (${ethnicPresets.length})` },
                  { id: 'ambient', label: `Ambient (${ambientPresets.length})` },
                  { id: 'gm', label: `GM (${gmPresets.length})` },
                  { id: 'saved', label: `Saved (${savedPresets.length})` },
                  { id: 'tunes', label: `Tunes (${tunes.length})` },
                ] as { id: LibraryTab; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    if (item.id === 'tunes') setFavoritesOnly(false);
                  }}
                  className={`py-1.5 px-2.5 text-xs font-semibold rounded transition-colors whitespace-nowrap tabular-nums min-h-[34px] ${
                    tab === item.id && !(favoritesOnly && item.id !== 'tunes')
                      ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 shadow-xs dark:shadow-none'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Search + Favorites */}
            <div className="flex-1 min-w-[200px] flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tab === 'tunes' ? 'Search tunes...' : 'Search instrument or GM #...'}
                  className="w-full h-9 pl-8 pr-2.5 text-xs bg-white dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
              </div>

              {tab === 'gm' && !favoritesOnly && (
                <select
                  value={gmFamily}
                  onChange={(e) => setGmFamily(e.target.value as PresetCategory | 'gm-all')}
                  className="h-9 px-2.5 text-xs bg-white dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:border-amber-500 shrink-0"
                >
                  {GM_FAMILY_TABS.map((fam) => (
                    <option key={fam.id} value={fam.id}>
                      {fam.label}
                    </option>
                  ))}
                </select>
              )}

              {tab !== 'tunes' && (
                <button
                  type="button"
                  onClick={() => setFavoritesOnly((v) => !v)}
                  title={favoritesOnly ? 'Show category presets' : 'Show starred favorites across all banks'}
                  aria-pressed={favoritesOnly}
                  className={`h-9 px-3 rounded-md border inline-flex items-center gap-1.5 text-xs font-medium transition-colors shrink-0 whitespace-nowrap ${
                    favoritesOnly
                      ? 'bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-300'
                      : 'bg-white dark:bg-[#0B0F17] border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-300'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-current' : ''}`} />
                  <span>Favorites</span>
                  <span className="font-mono tabular-nums text-[11px]">{favoriteIds.length}</span>
                </button>
              )}
            </div>
          </div>

          {saveOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!saveName.trim()) return;
                onSaveCurrentPatch(saveName.trim());
                setSaveName('');
                setSaveOpen(false);
                setTab('saved');
              }}
              className="flex items-center gap-2 pt-1 max-w-md"
            >
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Custom patch name..."
                autoFocus
                className="flex-1 h-9 px-3 text-xs bg-white dark:bg-[#07090E] border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                className="h-9 px-4 text-xs font-semibold bg-amber-500 text-slate-950 rounded-md hover:bg-amber-400 whitespace-nowrap"
              >
                Save to Library
              </button>
            </form>
          )}

          {importError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{importError}</p>
          )}
        </div>

        {/* Scrollable Grid Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {tab === 'tunes' ? (
            filteredTunes.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                No matching tunes found.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredTunes.map((tune) => {
                  const isPlayingThis = tuneState.isPlaying && tuneState.tuneId === tune.id;
                  return (
                    <div
                      key={tune.id}
                      className={`p-3.5 rounded-lg border transition-colors space-y-2 ${
                        isPlayingThis
                          ? 'bg-amber-500/10 border-amber-500/50'
                          : 'bg-slate-50/70 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {tune.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap mt-0.5">
                            <span>{tune.origin}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-cyan-700 dark:text-cyan-400">
                              {tune.bpm} BPM
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => (isPlayingThis ? onStopTune() : onPlayTune(tune, true))}
                          className={`min-w-[40px] min-h-[36px] px-3 rounded-md flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors shrink-0 ${
                            isPlayingThis
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-white dark:bg-[#111622] border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500'
                          }`}
                          title={isPlayingThis ? 'Stop tune' : 'Load suggested instrument & play tune'}
                        >
                          {isPlayingThis ? (
                            <>
                              <Square className="w-3 h-3 fill-current" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3 h-3 fill-current" />
                              <span>Play</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                        {tune.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            )
          ) : filteredPresets.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {favoritesOnly
                ? 'No favorite presets yet. Click the star icon on any instrument to pin it here.'
                : tab === 'saved'
                  ? 'No custom presets saved yet. Click Save Patch above to store your current sound.'
                  : 'No matching instruments found.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {filteredPresets.map((preset) => {
                const isActive = preset.id === activePatchId;
                const isFav = favoriteSet.has(preset.id);
                const isAuditioning = auditioningPresetId === preset.id;
                return (
                  <div
                    key={preset.id}
                    className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border transition-colors min-h-[56px] ${
                      isActive
                        ? 'bg-amber-500/10 border-amber-500/55 dark:border-amber-500/50'
                        : 'bg-slate-50/70 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => (isAuditioning ? onStopAudition() : onAuditionPreset(preset))}
                      title={isAuditioning ? 'Stop audition' : `Audition "${preset.name}"`}
                      aria-label={isAuditioning ? `Stop auditioning ${preset.name}` : `Audition ${preset.name}`}
                      className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 border transition-colors ${
                        isAuditioning
                          ? 'bg-amber-500 border-amber-500 text-slate-950'
                          : 'bg-white dark:bg-[#111622] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-amber-500/60 hover:text-amber-700 dark:hover:text-amber-300'
                      }`}
                    >
                      {isAuditioning ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSelectPatch(preset);
                        onClose();
                      }}
                      className="flex-1 text-left min-w-0 py-0.5"
                    >
                      <div
                        className={`text-xs font-semibold truncate ${
                          isActive
                            ? 'text-amber-800 dark:text-amber-300'
                            : 'text-slate-900 dark:text-slate-100 group-hover:text-amber-700 dark:group-hover:text-amber-300'
                        }`}
                      >
                        {preset.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate mt-0.5">
                        <span className="truncate">{preset.regionOrFamily || 'Instrument'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums shrink-0">
                          {preset.nodes.length} modules
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(preset.id)}
                        title={isFav ? 'Remove from favorites' : 'Pin to favorites'}
                        aria-label={isFav ? `Unfavorite ${preset.name}` : `Favorite ${preset.name}`}
                        className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                          isFav
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-300 dark:text-slate-600 opacity-70 group-hover:opacity-100 hover:text-amber-600 dark:hover:text-amber-400'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>

                      {tab === 'saved' && !favoritesOnly && (
                        <button
                          type="button"
                          onClick={() => onDeleteSavedPatch(preset.id)}
                          title="Delete saved preset"
                          className="w-8 h-8 rounded text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D121C] flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          <span>Click Play to audition in place, or click any instrument name to load it into the Patchbay.</span>
          <span className="font-mono tabular-nums shrink-0">
            {tab === 'tunes'
              ? `${filteredTunes.length} tunes`
              : `${filteredPresets.length} presets`}
          </span>
        </div>
      </div>
    </div>
  );
};
