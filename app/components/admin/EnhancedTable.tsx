"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  MoreVertical,
  Search,
  Eye,
  EyeOff,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FilterBuilder, FilterCondition } from "./FilterBuilder";
import { ExportButton } from "./ExportButton";
import { useConfirm } from "@/app/components/ConfirmDialog/ConfirmDialog";
import { Filter } from "lucide-react";

export interface Column<T> {
  key: string;
  header: string;
  width?: string;
  sortable?: boolean;
  render?: (value: any, row: T) => React.ReactNode;
  exportValue?: (row: T) => string | number | null | undefined; // Function to get exportable value
  searchValue?: (row: T) => string | number | null | undefined;
  /** Used by AdminDataGrid to supply MUI DataGrid's valueGetter when the column key does not directly match a field on the row object (e.g. computed fields like "name"). */
  valueGetter?: (row: T) => string | number | boolean | null | undefined;
  filterable?: boolean;
  visible?: boolean; // For column visibility
}

export interface BulkAction<T> {
  label: string;
  icon?: React.ReactNode;
  action: (selectedItems: T[]) => void | Promise<void>;
  variant?: "default" | "destructive" | "outline";
  requiresConfirmation?: boolean;
}

interface EnhancedTableProps<T> {
  data: T[];
  columns: Column<T>[];
  searchable?: boolean;
  searchPlaceholder?: string;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  disableClientSearch?: boolean;
  currentPage?: number;
  onPageChange?: (page: number) => void;
  pageSize?: number;
  onPageSizeChange?: (pageSize: number) => void;
  totalItems?: number;
  disableClientPagination?: boolean;
  pagination?: boolean;
  itemsPerPage?: number;
  pageSizeOptions?: number[];
  exportable?: boolean;
  onExport?: (data: T[]) => void;
  loading?: boolean;
  emptyMessage?: string;
  selectable?: boolean; // Enable row selection
  getRowId?: (row: T) => string | number; // Function to get unique ID for each row
  bulkActions?: BulkAction<T>[]; // Bulk action menu items
  onSelectionChange?: (selectedItems: T[]) => void; // Callback when selection changes
  enableFilterBuilder?: boolean; // Enable custom filter builder
  enableColumnSelection?: boolean; // Enable column selection for export
  mobileCardView?: boolean; // Enable card view on mobile
  renderMobileCard?: (row: T) => React.ReactNode; // Custom card renderer
  cardBreakpoint?: number; // Viewport width to switch to cards
}

type SortDirection = "asc" | "desc" | null;

const statusBadgeClasses: Record<string, string> = {
  approved: "bg-green-50 text-green-700",
  active: "bg-green-50 text-green-700",
  published: "bg-blue-50 text-blue-700",
  pending: "bg-amber-50 text-amber-700",
  in_review: "bg-amber-50 text-amber-700",
  pending_review: "bg-amber-50 text-amber-700",
  deferred: "bg-gray-100 text-gray-600",
  rejected: "bg-red-50 text-red-700",
  unpublished: "bg-gray-100 text-gray-500",
  closed: "bg-gray-100 text-gray-600",
  hired: "bg-emerald-50 text-emerald-700",
  draft: "bg-gray-100 text-gray-600",
  failed: "bg-red-50 text-red-700",
  confirmed: "bg-green-50 text-green-700",
  pending_tx: "bg-amber-50 text-amber-700",
};

function renderStatusBadge(status: string) {
  const normalized = status.toLowerCase().trim().replace(/\s+/g, "_");
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${statusBadgeClasses[normalized] ?? "bg-gray-100 text-gray-600"}`}
    >
      {normalized.replace(/_/g, " ")}
    </span>
  );
}

function normalizeSearchText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function getSearchableText(value: unknown) {
  if (value === null || value === undefined) {
    return "";
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }

  return "";
}

export function EnhancedTable<T extends Record<string, any>>({
  data,
  columns,
  searchable = true,
  searchPlaceholder = "Search...",
  searchQuery: controlledSearchQuery,
  onSearchQueryChange,
  disableClientSearch = false,
  currentPage: controlledCurrentPage,
  onPageChange,
  pageSize: controlledPageSize,
  onPageSizeChange,
  totalItems,
  disableClientPagination = false,
  pagination = true,
  itemsPerPage = 10,
  pageSizeOptions = [10, 25, 50],
  exportable = false,
  onExport,
  loading = false,
  emptyMessage = "No data found",
  selectable = false,
  getRowId,
  bulkActions = [],
  onSelectionChange,
  enableFilterBuilder = false,
  enableColumnSelection = false,
  mobileCardView = false,
  renderMobileCard,
  cardBreakpoint = 768,
}: EnhancedTableProps<T>) {
  const [confirm, confirmDialog] = useConfirm();
  const [internalSearchQuery, setInternalSearchQuery] = useState("");
  const [internalCurrentPage, setInternalCurrentPage] = useState(1);
  const [internalPageSize, setInternalPageSize] = useState(itemsPerPage);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);
  const [selectedRows, setSelectedRows] = useState<Set<string | number>>(
    new Set(),
  );
  // Initialize visible columns - always include select column if it exists
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(() => {
    const allKeys = columns.map((col) => col.key);
    return new Set(allKeys);
  });
  const [customFilters, setCustomFilters] = useState<FilterCondition[]>([]);
  const [filterLogic, setFilterLogic] = useState<"AND" | "OR">("AND");
  const [showFilterBuilder, setShowFilterBuilder] = useState(false);
  const [savedPresets, setSavedPresets] = useState<any[]>([]);
  const [isMobile, setIsMobile] = useState(false);
  const searchQuery = controlledSearchQuery ?? internalSearchQuery;
  const currentPage = controlledCurrentPage ?? internalCurrentPage;
  const pageSize = controlledPageSize ?? internalPageSize;

  // Track viewport width to toggle card view on mobile
  useEffect(() => {
    if (!mobileCardView) return;

    let resizeTimeout: ReturnType<typeof setTimeout>;
    const checkMobile = () => {
      const isSmall = window.innerWidth < (cardBreakpoint || 768);
      setIsMobile(isSmall);
    };

    const handleResize = () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(checkMobile, 150);
    };

    checkMobile();
    window.addEventListener("resize", handleResize);
    return () => {
      clearTimeout(resizeTimeout);
      window.removeEventListener("resize", handleResize);
    };
  }, [mobileCardView, cardBreakpoint]);

  // Filter visible columns - ensure select column is always visible if it exists
  const displayColumns = useMemo(() => {
    const selectColumn = columns.find((col) => col.key === 'select');
    const otherColumns = columns.filter((col) => col.key !== 'select' && visibleColumns.has(col.key));
    
    // Always include select column if it exists, then add other visible columns
    return selectColumn ? [selectColumn, ...otherColumns] : otherColumns;
  }, [columns, visibleColumns]);

  // Get row ID helper
  const getRowIdentifier = useCallback(
    (row: T, index: number): string | number => {
      if (getRowId) {
        return getRowId(row);
      }
      // Fallback to index or common ID fields
      return (row.id || row.user_id || row.userid || index) as string | number;
    },
    [getRowId],
  );

  // Load saved presets from localStorage
  useEffect(() => {
    if (enableFilterBuilder) {
      try {
        const saved = localStorage.getItem("filterPresets");
        if (saved) {
          setSavedPresets(JSON.parse(saved));
        }
      } catch (e) {
        // Ignore parse errors
      }
    }
  }, [enableFilterBuilder]);

  // Apply custom filters to data
  const applyCustomFilters = useCallback(
    (rows: T[], conditions: FilterCondition[], logic: "AND" | "OR"): T[] => {
      if (conditions.length === 0) return rows;

      return rows.filter((row) => {
        const results = conditions.map((condition) => {
          const value = row[condition.column];
          const filterValue = condition.value;

          switch (condition.operator) {
            case "equals":
              return String(value) === String(filterValue);
            case "contains":
              return String(value)
                .toLowerCase()
                .includes(String(filterValue).toLowerCase());
            case "startsWith":
              return String(value)
                .toLowerCase()
                .startsWith(String(filterValue).toLowerCase());
            case "endsWith":
              return String(value)
                .toLowerCase()
                .endsWith(String(filterValue).toLowerCase());
            case "greaterThan":
              return Number(value) > Number(filterValue);
            case "lessThan":
              return Number(value) < Number(filterValue);
            case "between":
              if (Array.isArray(filterValue) && filterValue.length === 2) {
                return (
                  Number(value) >= Number(filterValue[0]) &&
                  Number(value) <= Number(filterValue[1])
                );
              }
              return false;
            case "in":
              if (Array.isArray(filterValue)) {
                return filterValue.includes(String(value));
              }
              return false;
            default:
              return true;
          }
        });

        return logic === "AND" ? results.every(Boolean) : results.some(Boolean);
      });
    },
    []
  );

  // Filter data based on search query and custom filters
  const filteredData = useMemo(() => {
    // Ensure data is an array
    if (!Array.isArray(data)) return [];

    let result = data;

    // Apply search query
    if (!disableClientSearch && searchQuery) {
      const normalizedQuery = normalizeSearchText(searchQuery);
      result = result.filter((row) => {
        return displayColumns.some((col) => {
          const rawValue =
            col.searchValue?.(row) ?? col.exportValue?.(row) ?? row[col.key];
          const normalizedValue = normalizeSearchText(
            getSearchableText(rawValue),
          );

          if (!normalizedValue) {
            return false;
          }

          return normalizedValue.includes(normalizedQuery);
        });
      });
    }

    // Apply custom filters
    if (customFilters.length > 0) {
      result = applyCustomFilters(result, customFilters, filterLogic);
    }

    return result;
  }, [
    data,
    disableClientSearch,
    searchQuery,
    displayColumns,
    customFilters,
    filterLogic,
    applyCustomFilters,
  ]);

  useEffect(() => {
    if (controlledCurrentPage === undefined) {
      setInternalCurrentPage(1);
    }
  }, [controlledCurrentPage, searchQuery]);

  // Sort data
  const sortedData = useMemo(() => {
    if (!filteredData || !Array.isArray(filteredData)) return [];
    if (!sortColumn || !sortDirection) return filteredData;

    return [...filteredData].sort((a, b) => {
      const aValue = a[sortColumn];
      const bValue = b[sortColumn];

      if (aValue === null || aValue === undefined) return 1;
      if (bValue === null || bValue === undefined) return -1;

      const comparison =
        typeof aValue === "string"
          ? aValue.localeCompare(String(bValue))
          : aValue - bValue;

      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [filteredData, sortColumn, sortDirection]);

  // Paginate data
  const paginatedData = useMemo(() => {
    if (!sortedData) return [];
    if (!pagination || disableClientPagination) return sortedData;

    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    return sortedData.slice(startIndex, endIndex);
  }, [sortedData, currentPage, pageSize, pagination, disableClientPagination]);

  const visibleTotalItems = disableClientPagination
    ? totalItems ?? filteredData?.length ?? 0
    : filteredData?.length ?? 0;

  const totalPages = Math.max(1, Math.ceil(visibleTotalItems / pageSize));

  // Get selected items
  const selectedItems = useMemo(() => {
    if (!filteredData) return [];
    return filteredData.filter((row, index) =>
      selectedRows.has(getRowIdentifier(row, index)),
    );
  }, [filteredData, selectedRows, getRowIdentifier]);

  // Notify parent of selection changes
  useEffect(() => {
    if (onSelectionChange) {
      onSelectionChange(selectedItems);
    }
  }, [selectedItems, onSelectionChange]);

  const handleSort = (columnKey: string) => {
    if (sortColumn === columnKey) {
      if (sortDirection === "asc") {
        setSortDirection("desc");
      } else if (sortDirection === "desc") {
        setSortColumn(null);
        setSortDirection(null);
      } else {
        setSortDirection("asc");
      }
    } else {
      setSortColumn(columnKey);
      setSortDirection("asc");
    }
  };

  const handleSelectRow = (row: T, index: number) => {
    const rowId = getRowIdentifier(row, index);
    setSelectedRows((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(rowId)) {
        newSet.delete(rowId);
      } else {
        newSet.add(rowId);
      }
      return newSet;
    });
  };

  const handleSelectAll = () => {
    if (selectedRows.size === paginatedData.length) {
      setSelectedRows(new Set());
    } else {
      const allIds = new Set(
        paginatedData.map((row, index) => getRowIdentifier(row, index)),
      );
      setSelectedRows(allIds);
    }
  };

  const isAllSelected = useMemo(() => {
    return (
      paginatedData.length > 0 &&
      paginatedData.every((row, index) =>
        selectedRows.has(getRowIdentifier(row, index)),
      )
    );
  }, [paginatedData, selectedRows, getRowIdentifier]);

  const handleBulkAction = async (action: BulkAction<T>) => {
    if (selectedItems.length === 0) return;

    if (action.requiresConfirmation) {
      const confirmed = await confirm({
        title: `${action.label} ${selectedItems.length} item(s)?`,
        description: `Are you sure you want to ${action.label.toLowerCase()} ${selectedItems.length} item(s)?`,
        confirmLabel: action.label,
        tone: action.variant === "destructive" ? "danger" : "default",
      });
      if (!confirmed) return;
    }

    try {
      await action.action(selectedItems);
      // Clear selection after action
      setSelectedRows(new Set());
    } catch (error) {
      console.error("Bulk action error:", error);
    }
  };

  const toggleColumnVisibility = (columnKey: string) => {
    // Prevent hiding the select column
    if (columnKey === 'select') {
      return;
    }
    setVisibleColumns((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(columnKey)) {
        newSet.delete(columnKey);
      } else {
        newSet.add(columnKey);
      }
      return newSet;
    });
  };

  const showAllColumns = () => {
    setVisibleColumns(new Set(columns.map((col) => col.key)));
  };
  
  // Get visible column count excluding select column for display
  const visibleColumnCount = useMemo(() => {
    const selectColumn = columns.find((col) => col.key === 'select');
    if (selectColumn) {
      return visibleColumns.size; // Select column is always visible, so count includes it
    }
    return visibleColumns.size;
  }, [columns, visibleColumns]);

  const hideAllColumns = () => {
    setVisibleColumns(new Set());
  };

  const handleSavePreset = (preset: any) => {
    const updated = [...savedPresets, preset];
    setSavedPresets(updated);
    localStorage.setItem("filterPresets", JSON.stringify(updated));
  };

  const handleLoadPreset = (preset: any) => {
    setCustomFilters(preset.conditions);
    setFilterLogic(preset.logic);
  };

  const handleDeletePreset = (presetId: string) => {
    const updated = savedPresets.filter((p) => p.id !== presetId);
    setSavedPresets(updated);
    localStorage.setItem("filterPresets", JSON.stringify(updated));
  };

  const handleApplyFilters = (
    conditions: FilterCondition[],
    logic: "AND" | "OR"
  ) => {
    setCustomFilters(conditions);
    setFilterLogic(logic);
  };

  const getSortIcon = (columnKey: string) => {
    if (sortColumn !== columnKey) {
      return <ChevronUp className="h-4 w-4 text-gray-400" />;
    }
    if (sortDirection === "asc") {
      return <ChevronUp className="h-4 w-4 text-[#FFC905]" />;
    }
    if (sortDirection === "desc") {
      return <ChevronDown className="h-4 w-4 text-[#FFC905]" />;
    }
    return <ChevronUp className="h-4 w-4 text-gray-400" />;
  };

  const sortableColumns = useMemo(
    () => columns.filter((col) => col.sortable),
    [columns],
  );

  const skeletonRowCount = Math.max(5, Math.min(pageSize, 8));
  const desktopSkeletonColumns = useMemo(() => {
    const columnCount = Math.min(Math.max(displayColumns.length, 3), 4);
    const widths = ["34%", "26%", "22%", "18%"];

    return widths.slice(0, columnCount);
  }, [displayColumns.length]);

  const showCardView = mobileCardView && isMobile;
  const shouldRenderStatusBadge = useCallback(
    (columnKey: string, value: unknown) => {
      if (typeof value !== "string") return false;
      if (!value.trim()) return false;

      return /(status|state)$/i.test(columnKey) || columnKey === "review_status";
    },
    [],
  );

  const renderCellValue = useCallback(
    (column: Column<T>, row: T) => {
      const value = row[column.key];

      if (column.render) {
        return column.render(value, row);
      }

      if (shouldRenderStatusBadge(column.key, value)) {
        return renderStatusBadge(value);
      }

      return String(value ?? "");
    },
    [shouldRenderStatusBadge],
  );

  const DefaultCard = ({ row }: { row: T }) => {
    return (
      <div className="space-y-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="space-y-2">
          {displayColumns.map((col) => (
            <div key={col.key} className="flex justify-between items-start gap-3">
              <span className="text-xs font-medium text-gray-500 uppercase">
                {col.header}
              </span>
              <div className="text-sm text-gray-900 text-right">
                {renderCellValue(col, row)}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Search, Export, Bulk Actions, and Column Visibility Bar */}
      {(searchable ||
        exportable ||
        enableFilterBuilder ||
        (selectable && selectedItems.length > 0) ||
        columns.length > 1) && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            {searchable && (
              <div className="relative w-full flex-1 sm:max-w-md">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
                <Input
                  placeholder={searchPlaceholder}
                  value={searchQuery}
                  onChange={(e) => {
                    const nextQuery = e.target.value;
                    if (onSearchQueryChange) {
                      onSearchQueryChange(nextQuery);
                    } else {
                      setInternalSearchQuery(nextQuery);
                    }
                    if (onPageChange) {
                      onPageChange(1);
                    } else {
                      setInternalCurrentPage(1);
                    }
                  }}
                  className="pl-8"
                />
              </div>
            )}
            {showCardView && selectable && (
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <Checkbox checked={isAllSelected} onCheckedChange={handleSelectAll} />
                <span>Select page</span>
              </label>
            )}
            {enableFilterBuilder && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowFilterBuilder(true)}
                className="w-full gap-2 sm:w-auto"
              >
                <Filter className="h-4 w-4" />
                Custom Filters
                {customFilters.length > 0 && (
                  <Badge variant="secondary" className="ml-1">
                    {customFilters.length}
                  </Badge>
                )}
              </Button>
            )}
            {selectable && selectedItems.length > 0 && (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Badge variant="secondary" className="px-3 py-1">
                  {selectedItems.length} selected
                </Badge>
                {bulkActions.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm" className="w-full sm:w-auto">
                        <MoreVertical className="h-4 w-4 mr-2" />
                        Bulk Actions
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {bulkActions.map((action, index) => (
                        <DropdownMenuItem
                          key={index}
                          onClick={() => handleBulkAction(action)}
                          className={
                            action.variant === "destructive"
                              ? "text-red-600"
                              : ""
                          }
                        >
                          {action.icon && (
                            <span className="mr-2">{action.icon}</span>
                          )}
                          {action.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {showCardView && sortableColumns.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="w-full gap-2 sm:w-auto">
                    Sort
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {sortableColumns.map((column) => (
                    <DropdownMenuItem
                      key={column.key}
                      onClick={() => handleSort(column.key)}
                      className="flex items-center justify-between gap-2"
                    >
                      <span>{column.header}</span>
                      {getSortIcon(column.key)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {/* Column Visibility Toggle */}
            {columns.length > 1 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="w-full gap-2 sm:w-auto">
                    {visibleColumns.size === columns.length ? (
                      <Eye className="h-4 w-4" />
                    ) : (
                      <EyeOff className="h-4 w-4" />
                    )}
                    Columns ({visibleColumnCount}/{columns.length})
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <div className="px-2 py-1.5 text-sm font-semibold border-b">
                    Toggle Columns
                  </div>
                  {columns.map((column) => {
                    const isSelectColumn = column.key === 'select';
                    const isVisible = isSelectColumn || visibleColumns.has(column.key);
                    return (
                      <DropdownMenuItem
                        key={column.key}
                        onClick={(e) => {
                          e.preventDefault();
                          if (!isSelectColumn) {
                            toggleColumnVisibility(column.key);
                          }
                        }}
                        className={`flex items-center gap-2 ${isSelectColumn ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                      >
                        <Checkbox
                          checked={isVisible}
                          disabled={isSelectColumn}
                          onCheckedChange={() => {
                            if (!isSelectColumn) {
                              toggleColumnVisibility(column.key);
                            }
                          }}
                        />
                        <span className={isVisible ? "" : "text-gray-400"}>
                          {column.header || column.key}
                        </span>
                        {isSelectColumn && (
                          <span className="text-xs text-gray-400 ml-auto">(Always visible)</span>
                        )}
                      </DropdownMenuItem>
                    );
                  })}
                  <div className="border-t mt-1 pt-1">
                    <DropdownMenuItem
                      onClick={showAllColumns}
                      className="text-sm text-[#FFC905] cursor-pointer"
                    >
                      Show All
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={hideAllColumns}
                      className="text-sm text-gray-500 cursor-pointer"
                    >
                      Hide All
                    </DropdownMenuItem>
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {exportable && (
              <ExportButton
                data={filteredData}
                columns={displayColumns
                  .filter((col) => col.key !== 'select') // Exclude select column from export
                  .map((col) => ({
                    key: col.key,
                    header: col.header,
                    exportValue: col.exportValue, // Pass exportValue function if available
                  }))}
                fileName={`export-${new Date().toISOString().split("T")[0]}`}
                allowColumnSelection={enableColumnSelection}
                {...(onExport
                  ? {
                      // Only pass handlers if onExport is provided
                      onExportCSV: (selectedCols) => {
                        const colsToUse = selectedCols || displayColumns.filter((c) => c.key !== 'select').map((c) => c.key);
                        const filtered = filteredData.map((row) => {
                          const result: any = {};
                          colsToUse.forEach((key) => {
                            result[key] = row[key];
                          });
                          return result;
                        });
                        onExport(filtered);
                      },
                      onExportJSON: (selectedCols) => {
                        const colsToUse = selectedCols || displayColumns.filter((c) => c.key !== 'select').map((c) => c.key);
                        const filtered = filteredData.map((row) => {
                          const result: any = {};
                          colsToUse.forEach((key) => {
                            result[key] = row[key];
                          });
                          return result;
                        });
                        onExport(filtered);
                      },
                      onExportExcel: (selectedCols) => {
                        const colsToUse = selectedCols || displayColumns.filter((c) => c.key !== 'select').map((c) => c.key);
                        const filtered = filteredData.map((row) => {
                          const result: any = {};
                          colsToUse.forEach((key) => {
                            result[key] = row[key];
                          });
                          return result;
                        });
                        onExport(filtered);
                      },
                    }
                  : {
                      // If onExport is not provided, don't pass handlers
                      // ExportButton will use its default implementations
                    })}
              />
            )}
          </div>
        </div>
      )}

      {/* Custom Filter Builder Dialog */}
      {enableFilterBuilder && (
        <FilterBuilder
          columns={columns.map((col) => ({
            key: col.key,
            header: col.header,
            type: "string" as const, // Could be enhanced to detect type
          }))}
          onApply={handleApplyFilters}
          onSavePreset={handleSavePreset}
          savedPresets={savedPresets}
          onLoadPreset={handleLoadPreset}
          onDeletePreset={handleDeletePreset}
          open={showFilterBuilder}
          onOpenChange={setShowFilterBuilder}
        />
      )}

      {/* Table / Card View */}
      {showCardView ? (
        <div className="grid grid-cols-1 gap-4">
          {loading ? (
            Array.from({ length: pageSize }).map((_, idx) => (
              <div
                key={idx}
                className="h-32 animate-pulse rounded-2xl border border-gray-100 bg-gray-50 p-4"
              />
            ))
          ) : paginatedData.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-white p-6 text-center text-gray-500">
              {emptyMessage}
            </div>
          ) : (
            paginatedData.map((row, index) => {
              const rowId = getRowIdentifier(row, index);
              const isSelected = selectedRows.has(rowId);
              const cardContent = renderMobileCard ? (
                renderMobileCard(row)
              ) : (
                <DefaultCard row={row} />
              );

              return (
                <div
                  key={rowId}
                  className={`${selectable ? "relative" : ""} ${
                    isSelected && selectable ? "rounded-2xl ring-2 ring-[#FFC905]/60" : ""
                  }`}
                >
                  {selectable && (
                    <div className="absolute top-3 right-3 z-10">
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => handleSelectRow(row, index)}
                        aria-label="Select row"
                        className="bg-white"
                      />
                    </div>
                  )}
                  {cardContent}
                </div>
              );
            })
          )}
        </div>
      ) : loading ? (
        <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
          <div className="border-b border-gray-100 bg-gray-50">
            <div className="flex">
              {selectable && (
                <div className="w-[50px] px-4 py-3">
                  <div className="h-4 w-4 animate-pulse rounded bg-gray-200" />
                </div>
              )}
              {desktopSkeletonColumns.map((width, index) => (
                <div
                  key={`skeleton-header-${index}`}
                  style={{ width }}
                  className="flex-1 px-4 py-3"
                >
                  <div
                    className="h-3 animate-pulse rounded bg-gray-200"
                    style={{ width: `${Math.max(36, 72 - (index % 3) * 12)}%` }}
                  />
                </div>
              ))}
            </div>
          </div>
          <div>
            {Array.from({ length: skeletonRowCount }).map((_, rowIndex) => (
              <div key={rowIndex} className="flex border-b border-gray-50 last:border-0">
                {selectable && (
                  <div className="flex w-[50px] items-center px-4 py-4">
                    <div className="h-4 w-4 animate-pulse rounded bg-gray-100" />
                  </div>
                )}
                {desktopSkeletonColumns.map((width, columnIndex) => (
                  <div
                    key={`skeleton-row-${rowIndex}-column-${columnIndex}`}
                    style={{ width }}
                    className="flex flex-1 items-center px-4 py-4"
                  >
                    <div
                      className="h-4 animate-pulse rounded bg-gray-100"
                      style={{ width: `${Math.max(42, 86 - ((rowIndex + columnIndex) % 4) * 14)}%` }}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
          <Table>
            <TableHeader className="bg-gray-50 border-b border-gray-100">
              <TableRow className="border-b border-gray-100">
                {selectable && (
                  <TableHead className="w-[50px] py-3 px-4 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <Checkbox
                      checked={isAllSelected}
                      onCheckedChange={handleSelectAll}
                    />
                  </TableHead>
                )}
                {displayColumns.map((column) => (
                  <TableHead
                    key={column.key}
                    style={{ width: column.width }}
                    className={`py-3 px-4 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 ${column.sortable ? "cursor-pointer hover:bg-gray-100" : ""}`}
                    onClick={() => column.sortable && handleSort(column.key)}
                  >
                    <div className="flex items-center gap-2">
                      <span>{column.header}</span>
                      {column.sortable && getSortIcon(column.key)}
                    </div>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedData.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={displayColumns.length + (selectable ? 1 : 0)}
                    className="text-center py-8 text-gray-500"
                  >
                    {emptyMessage}
                  </TableCell>
                </TableRow>
              ) : (
                paginatedData.map((row, index) => {
                  const rowId = getRowIdentifier(row, index);
                  const isSelected = selectedRows.has(rowId);
                  return (
                    <TableRow
                      key={rowId}
                      className={`border-b border-gray-50 transition-colors hover:bg-gray-50 last:border-0 ${isSelected ? "bg-[#FFC905]/10" : ""}`}
                    >
                      {selectable && (
                        <TableCell className="py-3 px-4 text-sm text-gray-700">
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => handleSelectRow(row, index)}
                          />
                        </TableCell>
                      )}
                      {displayColumns.map((column) => (
                        <TableCell key={column.key} className="py-3 px-4 text-sm text-gray-700">
                          {renderCellValue(column, row)}
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Pagination */}
      {pagination && totalPages > 1 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-gray-600">
            {filteredData.length > 0 ? (
              <>
                Showing{" "}
                <span className="font-medium">
                  {Math.min((currentPage - 1) * pageSize + 1, visibleTotalItems)}
                </span>{" "}
                to{" "}
                <span className="font-medium">
                  {Math.min(currentPage * pageSize, visibleTotalItems)}
                </span>{" "}
                of <span className="font-medium">{visibleTotalItems}</span>{" "}
                results
              </>
            ) : (
              <>Showing 0 results</>
            )}
            {selectable && selectedItems.length > 0 && (
              <span className="ml-2 text-[#FFC905]">
                • {selectedItems.length} selected
              </span>
            )}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 text-sm text-gray-600">
              <span>Rows:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (onPageSizeChange) {
                    onPageSizeChange(next);
                  } else {
                    setInternalPageSize(next);
                  }

                  if (onPageChange) {
                    onPageChange(1);
                  } else {
                    setInternalCurrentPage(1);
                  }
                }}
                className="border border-gray-200 rounded-md px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-[#FFC905] focus:border-transparent bg-white"
              >
                {pageSizeOptions.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const nextPage = Math.max(currentPage - 1, 1);
                if (onPageChange) {
                  onPageChange(nextPage);
                } else {
                  setInternalCurrentPage(nextPage);
                }
              }}
              disabled={currentPage === 1}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <div className="text-sm font-medium">
              Page {currentPage} of {totalPages}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const nextPage = Math.min(currentPage + 1, totalPages);
                if (onPageChange) {
                  onPageChange(nextPage);
                } else {
                  setInternalCurrentPage(nextPage);
                }
              }}
              disabled={currentPage === totalPages}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
      {confirmDialog}
    </div>
  );
}
