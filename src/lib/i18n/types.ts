import type { AspectRatio, CollageLayout, MapThemeId, TransportMode } from '@/types/trip';
import type { DemoTripSlug } from '@/lib/demo/sample-trip';

export type Locale = 'en' | 'pt-BR' | 'es' | 'fr';

export const DEFAULT_LOCALE: Locale = 'en';

export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'pt-BR', 'es', 'fr'] as const;

export interface LocaleOption {
  code: Locale;
  shortLabel: string;
  nativeLabel: string;
}

export const LOCALE_OPTIONS: readonly LocaleOption[] = [
  { code: 'en', shortLabel: 'EN', nativeLabel: 'English' },
  { code: 'pt-BR', shortLabel: 'PT-BR', nativeLabel: 'Português (Brasil)' },
  { code: 'es', shortLabel: 'ES', nativeLabel: 'Español' },
  { code: 'fr', shortLabel: 'FR', nativeLabel: 'Français' },
] as const;

export interface DemoTripCopy {
  title: string;
  tagline: string;
  dateLabel: string;
  badge: string;
}

export interface Messages {
  meta: {
    title: string;
    description: string;
  };
  language: {
    label: string;
    selectAria: string;
  };
  home: {
    tagline: string;
    privacyBadge: string;
    createTitle: string;
    createSubtitle: string;
    trySampleLink: string;
    savedTripsTitle: (count: number) => string;
    savedAutomatically: string;
    restoreBackupButton: string;
    restoringBackup: string;
    alreadyHaveBackupTitle: string;
    alreadyHaveBackupPrefix: string;
    alreadyHaveBackupSuffix: string;
    errorRestoreBackup: string;
    tripCardStats: (
      stops: number,
      photos: number,
      distanceFormatted: string,
      unit?: 'km' | 'mi'
    ) => string;
    openTrip: string;
    deleteTripAria: (title: string) => string;
    deleteConfirmTitle: (title: string) => string;
    deleteConfirmBody: string;
    deleteCancel: string;
    deleteConfirmAction: string;
    deletingTrip: string;
    errorDeleteTrip: string;
  };
  importWizard: {
    sampleTitle: string;
    sampleSubtitle: string;
    openSavedTrip: string;
    previewButton: string;
    loadingShort: string;
    step1Title: string;
    photosCountBadge: (total: number, withLocation: number) => string;
    dropzoneTitle: string;
    selectPhotosButton: string;
    dropzoneSubtitle: string;
    addedPhotosStatus: (count: number) => string;
    addStopsStep2Hint: string;
    clear: string;
    step2Title: string;
    optional: string;
    stopsCountBadge: (count: number) => string;
    placeSearchPlaceholder: string;
    pasteLabel: string;
    pastePlaceholder: string;
    addStopsButton: string;
    step2FooterHint: string;
    tripTitlePlaceholder: string;
    createTripVideoCta: string;
    busyReadingPhotos: string;
    busyRestoringFile: (filename: string) => string;
    busyOpeningFile: (filename: string) => string;
    busyPreparingPhoto: (current: number, total: number) => string;
    busyMappingStops: string;
    busyLoadingSample: (title: string) => string;
    busyLoadingSamplePhotos: (title: string, current: number, total: number) => string;
    busyBuildingMap: string;
    errorReadPhotos: string;
    errorNoPlacesFound: string;
    errorParseItinerary: string;
    errorNeedPhotosOrStop: string;
    errorNoLocationInfo: string;
    errorCreateTrip: string;
    errorLoadSample: string;
    errorOpenSavedTrip: string;
    errorInvalidBackupFile: string;
    errorUnsupportedBackup: string;
  };
  demoTrips: Record<DemoTripSlug, DemoTripCopy>;
  placeSearch: {
    defaultPlaceholder: string;
  };
  studio: {
    openingStudio: string;
    tripNotFoundTitle: string;
    tripNotFoundBody: string;
    backToHome: string;
    allTripsTitle: string;
    headerCounts: (stops: number, photos: number) => string;
    saving: string;
    saved: string;
    exportVideo: string;
    undoTitle: string;
    redoTitle: string;
    undoAria: string;
    redoAria: string;
    tabStops: (count: number) => string;
    tabStyle: string;
  };
  stopSidebar: {
    title: (count: number) => string;
    subtitle: string;
    addStopButton: string;
    addStopAtLabel: string;
    positionStart: string;
    positionAfter: (index: number) => string;
    positionEnd: string;
    positionRoundTrip: string;
    roundTripPlaceholder: string;
    searchPlacePlaceholder: string;
    noPhotosRequiredHint: string;
    stopOnlyNoPhotos: string;
    photosRatio: (featured: number, total: number) => string;
    stopNameLabel: string;
    regionCountryLabel: string;
    startDateLabel: string;
    endDateLabel: string;
    collageStyleLabel: string;
    collagePhotosLabel: string;
    emptyStopHint: string;
    moveEarlierTitle: string;
    moveLaterTitle: string;
    movePin: string;
    clickMap: string;
    deleteStop: string;
    featuredLimitWarning: string;
    dismissWarningAria: string;
    featuredOrderLabel: string;
    movePhotoEarlierAria: (filename: string) => string;
    movePhotoLaterAria: (filename: string) => string;
    featuredPhotoSelectedAria: (filename: string, position: number) => string;
    featuredPhotoUnselectedAria: (filename: string) => string;
    stopDeletedBanner: (name: string) => string;
    undoAction: string;
    unplacedTitle: (count: number) => string;
    unplacedHint: string;
    unplacedSelectStopFirst: string;
    unplacedAssignToStopHint: (stopName: string) => string;
    assignPhotoToStopTitle: (filename: string, stopName: string) => string;
    unplacedSelectStopTitle: (filename: string) => string;
    transportModes: Record<TransportMode, string>;
    collageLayouts: Record<CollageLayout, string>;
  };
  stage: {
    coveredBySocialUi: string;
    pinPickingBanner: string;
    cancelPinPicking: string;
    loadingMap: string;
  };
  playback: {
    playAria: string;
    pauseAria: string;
    restartTitle: string;
    jumpToStopTitle: (name: string) => string;
    scrubberAria: string;
    reelsGuide: string;
    reelsGuideTitle: string;
  };
  stylePanel: {
    title: string;
    subtitle: string;
    videoFormatLabel: string;
    aspectSubtitles: Record<AspectRatio, string>;
    mapStyleLabel: string;
    mapThemes: Record<MapThemeId, { label: string; description: string }>;
    videoLengthLabel: string;
    durationAuto: string;
    openingEndingTextLabel: string;
    tripTitlePlaceholder: string;
    subtitlePlaceholder: string;
    toggleOpeningCard: string;
    toggleTopBar: string;
    toggleEndingStats: string;
    distanceUnitLabel: string;
    creatingBackup: string;
    downloadBackup: string;
  };
  exportModal: {
    title: string;
    subtitle: string;
    recommended: string;
    resolutionTagHd: string;
    resolutionTagFast: string;
    fps30Sub: string;
    fps60Sub: string;
    smoothBadge: string;
    durationLabel: (formatted: string) => string;
    fpsCodecLabel: (fps: number) => string;
    estimatedSize: (mb: number) => string;
    phase1Preparing: string;
    phase1Caching: string;
    phase2Encoding: string;
    elapsed: (formatted: string) => string;
    tilesCached: (count: number) => string;
    eta: (formatted: string) => string;
    cancelRender: string;
    close: string;
    renderButton: (quality: '1080p' | '720p', fps: number) => string;
    mp4Ready: (sizeMb: number, width: number, height: number, fps: number) => string;
    renderAgain: string;
    technicalDetailsShow: string;
    technicalDetailsHide: string;
    framesVerified: (verified: number, total: number) => string;
    blankFrames: (count: number) => string;
    totalElapsed: (formatted: string) => string;
    renderEncodeStat: (seconds: string) => string;
    avgFrameStat: (ms: number) => string;
    stageTimingStat: (mapSec: string, probeSec: string, overlaySec: string, encodeSec: string) => string;
    backToStudio: string;
    downloadMp4: string;
    statusInitTileCache: string;
    statusProbingEncoder: string;
    statusDecodingPhotos: string;
    statusCachingTiles: (current: number, total: number, cachedTiles: number) => string;
    statusRenderingFrame: (current: number, total: number) => string;
    statusFinalizingMp4: string;
    statusComplete: string;
    statusCancelled: string;
    errorExportFailed: string;
    capabilityBrowserOnly: string;
    capabilityNoWebCodecs: string;
    capabilityNoH264Profile: string;
    capabilityUnavailableFallback: string;
  };
  videoOverlay: {
    introPill: (stops: number, photos: number) => string;
    statDays: string;
    statStops: string;
    statPhotos: string;
  };
  tripDefaults: {
    myTrip: string;
    regionAdventure: (region: string) => string;
    fromTo: (start: string, end: string) => string;
  };
}
