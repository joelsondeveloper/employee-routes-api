import {useEffect} from "react";
import {CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap} from "react-leaflet";
import L, {type LatLngBoundsExpression} from "leaflet";
import type {RouteGroup, RouteStop} from "../types/api";
import {groupPassengersByLocation} from "../lib/route-map-utils";
import {carColor, carInk} from "../lib/car-colors";

function MapViewport({stops}: {stops: RouteStop[]}) {
  const map = useMap();
  useEffect(() => {
    if (stops.length === 0) return;
    const bounds: LatLngBoundsExpression = stops.map((stop) => [stop.latitude, stop.longitude]);
    const fit = () => map.fitBounds(bounds, {padding: [28, 28], maxZoom: 14});
    fit();
    // The panel is often still being laid out (or hidden while the employee page
    // is shown) on the first fit; re-fit whenever its size actually changes.
    const observer = new ResizeObserver(() => { map.invalidateSize(); fit(); });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, stops]);
  return null;
}

/** Numbered stop badge in the car's color; only used for the selected car, which is zoomed in, so badges do not overlap. */
function stopIcon(order: number, color: string, rejected: boolean): L.DivIcon {
  return L.divIcon({
    className: "stop-badge-icon",
    html: `<span class="stop-badge${rejected ? " rejected" : ""}" style="--car-color:${color};--car-ink:${carInk(color)}">${order}</span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

export function RouteMap({groups, selectedGroup}: {groups: RouteGroup[]; selectedGroup?: RouteGroup | undefined}) {
  const origin = groups[0]?.stops.find((stop) => stop.type === "ORIGIN");
  const passengers = groups.flatMap((group) => group.stops
    .filter((stop) => stop.type === "EMPLOYEE")
    .map((stop, index) => ({stop, order: index + 1, groupNumber: group.groupNumber})));
  const passengerLocations = groupPassengersByLocation(passengers);
  const selectedStops = selectedGroup?.stops ?? [];
  // No car selected: fit every stop, so the first view shows the whole operation.
  const stopsToFit = selectedGroup ? selectedStops : [...(origin ? [origin] : []), ...passengers.map(({stop}) => stop)];
  const center: [number, number] = origin ? [origin.latitude, origin.longitude] : [-8.1678849, -34.9442083];
  const rejectedNumbers = new Set(groups.filter((group) => group.status === "REJECTED").map((group) => group.groupNumber));

  return <div className="map-shell" role="region" aria-label="Mapa da sequência de paradas">
    <MapContainer center={center} zoom={11} zoomSnap={0.25} scrollWheelZoom={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {origin && <CircleMarker center={[origin.latitude, origin.longitude]} radius={10}
        pathOptions={{color: "#ffffff", fillColor: "#102a43", fillOpacity: 1, weight: 3}}>
        <Tooltip>Empresa · origem</Tooltip><Popup><strong>Empresa</strong><br />Origem dos grupos</Popup>
      </CircleMarker>}
      {passengerLocations.map(({latitude, longitude, passengers: locationPassengers}) => {
        const first = locationPassengers[0]!;
        const color = carColor(first.groupNumber);
        const inSelected = locationPassengers.some(({groupNumber}) => groupNumber === selectedGroup?.groupNumber);
        const dimmed = Boolean(selectedGroup) && !inSelected;
        const overlapping = locationPassengers.length > 1;
        const markerKey = locationPassengers.map(({groupNumber, stop}) => `${groupNumber}-${stop.id}`).join("|");
        const popup = <Popup>
          {overlapping ? <>
            <strong>{locationPassengers.length} paradas no mesmo ponto</strong>
            <ul>{locationPassengers.map(({stop, order, groupNumber}) => <li key={`${groupNumber}-${stop.id}`}>Carro {groupNumber} · parada {order}: {stop.name}</li>)}</ul>
          </> : <><strong>{first.stop.name}</strong><br />Carro {first.groupNumber} · parada {first.order}</>}
        </Popup>;
        if (inSelected && !overlapping) {
          return <Marker key={markerKey} position={[latitude, longitude]} icon={stopIcon(first.order, color, rejectedNumbers.has(first.groupNumber))}
            title={`Parada ${first.order}: ${first.stop.name}`}>{popup}</Marker>;
        }
        return <CircleMarker key={markerKey} center={[latitude, longitude]}
          radius={overlapping ? 9 : 7}
          pathOptions={{
            color: dimmed ? "#9fb3c8" : "#ffffff",
            fillColor: dimmed ? "#9fb3c8" : color,
            fillOpacity: dimmed ? 0.45 : 0.95,
            weight: 2,
            dashArray: rejectedNumbers.has(first.groupNumber) && !dimmed ? "3 3" : undefined,
          }}>
          <Tooltip direction="top">
            {overlapping ? `${locationPassengers.length} paradas no mesmo ponto` : `Carro ${first.groupNumber} · ${first.stop.name}`}
          </Tooltip>
          {popup}
        </CircleMarker>;
      })}
      {selectedStops.length > 1 && <Polyline key={selectedGroup?.groupNumber} interactive={false} positions={selectedStops.map((stop) => [stop.latitude, stop.longitude] as [number, number])}
        pathOptions={{color: carColor(selectedGroup!.groupNumber), weight: 4, opacity: .9,
          // Same code as the legend: a dashed line only for a car that needs attention.
          dashArray: selectedGroup!.status === "REJECTED" ? "8 7" : undefined}} />}
      <MapViewport stops={stopsToFit} />
    </MapContainer>
  </div>;
}
