// Height of a full-width genre tile (the Discover genre tiles and the followed-genre tiles on Playlists).
// Phones keep 160. On a tablet the tile takes the shape of the artwork itself (3:2, like the genre pictures), so the
// whole picture shows instead of a thin wide strip of it.
const TILE_PICTURE_RATIO = 1.5;

export const genreTileHeight = (windowWidth: number): number =>
  windowWidth >= 600 ? Math.round((windowWidth - 40) / TILE_PICTURE_RATIO) : 160;
