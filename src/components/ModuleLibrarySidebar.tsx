import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  PanelLeftClose,
  Power,
  Trash2,
  GripVertical,
  Crosshair,
} from 'lucide-react';
import {
  ADDABLE_CATEGORY_ORDER,
  ADDABLE_MODULE_TYPES,
  MODULE_CATEGORY_META,
  MODULE_REGISTRY,
  isCyanModuleCategory,
} from '../engine/moduleRegistry';
import { ModuleCategory, ModuleType, SynthPatch } from '../engine/types';

type SidebarTab = 'catalog' | 'inPatch';

interface ModuleLibrarySidebarProps {
  patch: SynthPatch;
  selectedNodeId: string | null;
  onAddModule: (type: ModuleType) => void;
  onSelectNode: (nodeId: string) => void;
  onFocusNode?: (nodeId: string) => void;
  onToggleBypass: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onCollapse?: () => void;
}

export const MODULE_DRAG_MIME = 'application/x-timbre-module';

export const ModuleLibrarySidebar: React.FC<ModuleLibrarySidebarProps> = ({
  patch,
  selectedNodeId,
  onAddModule,
  onSelectNode,
  onFocusNode,
  onToggleBypass,
  onDeleteNode,
  onCollapse,
}) => {
  const [tab, setTab] = useState<SidebarTab>('catalog');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<ModuleCategory | 'all'>('all');

  const query = search.trim().toLowerCase();

  const groupedCatalog = useMemo(() => {
    const categories =
      categoryFilter === 'all' ? ADDABLE_CATEGORY_ORDER : [categoryFilter];

    return categories
      .map((cat) => {
        const meta = MODULE_CATEGORY_META[cat];
        const items = ADDABLE_MODULE_TYPES.filter((type) => {
          const def = MODULE_REGISTRY[type];
          if (!def || def.category !== cat) return false;
          if (!query) return true;
          return (
            def.label.toLowerCase().includes(query) ||
            def.description.toLowerCase().includes(query) ||
            meta.label.toLowerCase().includes(query) ||
            type.toLowerCase().includes(query)
          );
        });
        return { category: cat, meta, items };
      })
      .filter((group) => group.items.length > 0);
  }, [categoryFilter, query]);

  const connectionCountByNode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of patch.connections) {
      counts.set(c.fromNode, (counts.get(c.fromNode) ?? 0) + 1);
      counts.set(c.toNode, (counts.get(c.toNode) ?? 0) + 1);
    }
    return counts;
  }, [patch.connections]);

  const filteredPatchNodes = useMemo(() => {
    if (!query) return patch.nodes;
    return patch.nodes.filter((n) => {
      const def = MODULE_REGISTRY[n.type];
      const label = (n.label || def?.label || n.type).toLowerCase();
      const typeLabel = (def?.label || n.type).toLowerCase();
      const catLabel = def ? MODULE_CATEGORY_META[def.category].label.toLowerCase() : '';
      return label.includes(query) || typeLabel.includes(query) || catLabel.includes(query);
    });
  }, [patch.nodes, query]);

  return (
    <aside className="h-full bg-white dark:bg-[#111622] border-r border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
      {onCollapse && (
        <div className="hidden lg:flex items-center justify-between px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-[#0E131D] shrink-0">
          <span className="text-[11px] font-semibold tracking-wide text-slate-600 dark:text-slate-300">
            Modules
          </span>
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse modules sidebar"
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Controls: Catalog vs In Patch + Search */}
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-[#07090E] rounded-md border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={`py-1.5 px-2 text-xs font-semibold rounded transition-colors whitespace-nowrap min-h-[34px] ${
              tab === 'catalog'
                ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 shadow-xs dark:shadow-none'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Catalog ({ADDABLE_MODULE_TYPES.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('inPatch')}
            className={`py-1.5 px-2 text-xs font-semibold rounded transition-colors whitespace-nowrap min-h-[34px] tabular-nums ${
              tab === 'inPatch'
                ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 shadow-xs dark:shadow-none'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            In Patch ({patch.nodes.length})
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === 'catalog' ? 'Search modules to add...' : 'Filter modules in patch...'
            }
            className="w-full h-9 pl-8 pr-2.5 text-xs bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>

        {tab === 'catalog' && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              All
            </button>
            {ADDABLE_CATEGORY_ORDER.map((cat) => {
              const meta = MODULE_CATEGORY_META[cat];
              const isActive = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? meta.accent === 'cyan'
                        ? 'bg-cyan-600 text-white dark:bg-cyan-400 dark:text-slate-950'
                        : 'bg-amber-500 text-slate-950'
                      : 'bg-slate-100 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {meta.shortLabel}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Body List */}
      <div className="flex-1 overflow-y-auto">
        {tab === 'catalog' ? (
          groupedCatalog.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No matching modules found.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
              {groupedCatalog.map(({ category, meta, items }) => {
                const isCyan = meta.accent === 'cyan';
                return (
                  <div key={category} className="py-2">
                    <div className="px-3 py-1 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <span>{meta.label}</span>
                      <span
                        className={`font-mono tabular-nums ${
                          isCyan
                            ? 'text-cyan-700 dark:text-cyan-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {items.length}
                      </span>
                    </div>

                    <div className="mt-0.5">
                      {items.map((type) => {
                        const def = MODULE_REGISTRY[type];
                        const inCount = def.ports.filter((p) => p.direction === 'in').length;
                        const outCount = def.ports.filter((p) => p.direction === 'out').length;
                        return (
                          <div
                            key={type}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(MODULE_DRAG_MIME, type);
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            className="group flex items-center gap-2 px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-grab active:cursor-grabbing"
                          >
                            <GripVertical
                              className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-500 dark:group-hover:text-slate-400 shrink-0"
                              aria-hidden="true"
                            />
                            <button
                              type="button"
                              onClick={() => onAddModule(type)}
                              title={`Click or drag to add ${def.label} to patchbay`}
                              className="flex-1 min-w-0 text-left"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {def.label}
                                </span>
                                <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                                  {inCount}→{outCount}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {def.description}
                              </p>
                            </button>
                            <button
                              type="button"
                              onClick={() => onAddModule(type)}
                              title={`Add ${def.label}`}
                              aria-label={`Add ${def.label}`}
                              className={`w-7 h-7 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                isCyan
                                  ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-slate-500 dark:text-slate-400 group-hover:border-cyan-500/60 group-hover:text-cyan-700 dark:group-hover:text-cyan-300'
                                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-slate-500 dark:text-slate-400 group-hover:border-amber-500/60 group-hover:text-amber-700 dark:group-hover:text-amber-300'
                              }`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : filteredPatchNodes.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No modules match your filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
            {filteredPatchNodes.map((node) => {
              const def = MODULE_REGISTRY[node.type];
              if (!def) return null;
              const isSelected = selectedNodeId === node.id;
              const isCyan = isCyanModuleCategory(def.category);
              const connCount = connectionCountByNode.get(node.id) ?? 0;
              const displayName = node.label || def.label;
              const isRenamed = Boolean(node.label && node.label !== def.label);

              return (
                <div
                  key={node.id}
                  className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 transition-colors min-h-[50px] ${
                    isSelected
                      ? 'bg-amber-500/12 dark:bg-amber-500/10'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                  } ${node.bypassed ? 'opacity-60' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectNode(node.id)}
                    className="flex-1 text-left min-w-0 py-0.5"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`text-xs font-semibold truncate ${
                          isSelected
                            ? 'text-amber-800 dark:text-amber-300'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {displayName}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate mt-0.5">
                      <span
                        className={
                          isCyan
                            ? 'text-cyan-700 dark:text-cyan-400 font-medium'
                            : 'text-amber-700 dark:text-amber-400 font-medium'
                        }
                      >
                        {isRenamed ? def.label : MODULE_CATEGORY_META[def.category].shortLabel}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {connCount} {connCount === 1 ? 'cable' : 'cables'}
                      </span>
                      {node.bypassed && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Bypassed</span>
                        </>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {onFocusNode && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectNode(node.id);
                          onFocusNode(node.id);
                        }}
                        title={`Center ${displayName} in patchbay`}
                        aria-label={`Center ${displayName} in patchbay`}
                        className="w-7 h-7 rounded flex items-center justify-center text-slate-400 hover:text-cyan-700 dark:text-slate-500 dark:hover:text-cyan-300 opacity-75 group-hover:opacity-100 transition-colors"
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {node.type !== 'output' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onToggleBypass(node.id)}
                          title={node.bypassed ? 'Enable module' : 'Bypass module'}
                          aria-label={node.bypassed ? `Enable ${displayName}` : `Bypass ${displayName}`}
                          className={`w-7 h-7 rounded flex items-center justify-center transition-colors ${
                            node.bypassed
                              ? 'text-slate-500 dark:text-slate-400 hover:text-amber-600'
                              : 'text-amber-700 dark:text-amber-400 hover:bg-amber-500/10'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteNode(node.id)}
                          title="Delete module"
                          aria-label={`Delete ${displayName}`}
                          className="w-7 h-7 rounded flex items-center justify-center text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400 opacity-75 group-hover:opacity-100 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Subtle footer tip */}
      <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-[#0E131D] text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
        {tab === 'catalog'
          ? 'Click or drag any module onto the patchbay.'
          : 'Click a module to inspect, or center it on the canvas.'}
      </div>
    </aside>
  );
};
