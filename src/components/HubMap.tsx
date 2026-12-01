import React, { useState, useCallback } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  APILoadingStatus,
} from '@vis.gl/react-google-maps';
import { MapPin } from 'lucide-react';
import { HUB_COORDINATES } from '../lib/constants';

interface HubItem {
  id: string;
  name: string;
  country: string;
  address: string;
  lat: number;
  lng: number;
  role: string;
}

function HubMarker({
  hub,
  isSelected,
  onSelect,
}: {
  hub: HubItem;
  isSelected: boolean;
  onSelect: (hub: HubItem) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: hub.lat, lng: hub.lng }}
        onClick={() => onSelect(hub)}
        title={hub.name}
      >
        <Pin
          background={isSelected ? '#ea580c' : '#0f172a'}
          borderColor={isSelected ? '#c2410c' : '#334155'}
          glyphColor="#ffffff"
          scale={isSelected ? 1.2 : 1.0}
        />
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={() => onSelect(hub)}>
          <div className="p-1 text-slate-900">
            <p className="text-xs font-semibold text-orange-600 mb-0.5">{hub.country}</p>
            <p className="text-sm font-bold leading-snug mb-1">{hub.name}</p>
            <p className="text-xs text-slate-600 leading-relaxed">{hub.address}</p>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function MapViewport({
  selectedHub,
  onSelectHub,
}: {
  selectedHub: HubItem;
  onSelectHub: (hub: HubItem) => void;
}) {
  const status = useApiLoadingStatus();

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="h-[420px] w-full bg-slate-100 border border-slate-200 rounded-xl flex flex-col items-center justify-center p-6 text-center">
        <MapPin className="w-8 h-8 text-slate-500 mb-3" />
        <p className="text-sm font-semibold text-slate-900 mb-1">{selectedHub.name}</p>
        <p className="text-xs text-slate-600 max-w-md">{selectedHub.address}</p>
      </div>
    );
  }

  return (
    <div className="h-[420px] w-full rounded-xl overflow-hidden border border-slate-200">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        center={{ lat: selectedHub.lat, lng: selectedHub.lng }}
        zoom={11}
        gestureHandling="greedy"
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        {HUB_COORDINATES.map((hub) => (
          <HubMarker
            key={hub.id}
            hub={hub}
            isSelected={hub.id === selectedHub.id}
            onSelect={onSelectHub}
          />
        ))}
      </GoogleMap>
    </div>
  );
}

export function HubMap() {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const [selectedHub, setSelectedHub] = useState<HubItem>(HUB_COORDINATES[0]);

  const handleSelect = useCallback((hub: HubItem) => {
    setSelectedHub(hub);
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {HUB_COORDINATES.map((hub) => {
          const active = hub.id === selectedHub.id;
          return (
            <button
              key={hub.id}
              type="button"
              onClick={() => setSelectedHub(hub)}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 border ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {hub.country} · {hub.id.charAt(0).toUpperCase() + hub.id.slice(1)}
            </button>
          );
        })}
      </div>

      {apiKey ? (
        <APIProvider apiKey={apiKey} libraries={['marker']} language="en" region="US">
          <MapViewport selectedHub={selectedHub} onSelectHub={handleSelect} />
        </APIProvider>
      ) : (
        <div className="h-[420px] w-full bg-slate-100 border border-slate-200 rounded-xl flex flex-col items-center justify-center p-6 text-center">
          <MapPin className="w-8 h-8 text-orange-600 mb-3" />
          <p className="text-base font-semibold text-slate-900 mb-1">{selectedHub.name}</p>
          <p className="text-sm text-slate-600 max-w-md mb-2">{selectedHub.address}</p>
          <p className="text-xs font-mono text-slate-500">
            Coordinates: {selectedHub.lat.toFixed(4)}, {selectedHub.lng.toFixed(4)}
          </p>
        </div>
      )}
    </div>
  );
}
