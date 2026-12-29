//! Picks the pieces of a radar image that the contract needs.
//!
//! A radar image weighs 870 MB, so nobody wants to keep it. Its [`Outline`] is enough: the hashes of
//! its blocks of 1 MiB, 27 KB in all. With the outline and the few blocks that show a parcel, anyone
//! can prove what the image contains there. An outline needs no trust: it must lead to the hash that
//! Copernicus signed.

use canopee_core::blake3::{
    hash_chunk, hash_parent, left_size, spans, to_bytes, Hash, Proof, Span, VerifiedFile, CHUNK,
};
use canopee_core::parcel::Parcel;
use canopee_core::radar::ground::{Grid, Position};
use canopee_core::radar::level::{Scene, Window};
use canopee_core::radar::tiff::{Cell, Image, FINE, POINTS_ACROSS};
use canopee_core::{Error, Result};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::iter::once;
use std::ops::Range;

/// Chunks in a block.
const BLOCK_CHUNKS: u32 = 1024;
/// Bytes of a block. The last one of a file is often shorter.
pub const BLOCK: usize = BLOCK_CHUNKS as usize * CHUNK;

/// Hashes of the blocks of a file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outline {
    /// Number of 1 KiB chunks of the file.
    pub chunks: u32,
    pub hashes: Vec<Hash>,
}

/// Some blocks of a file, by position.
pub type Blocks<'a> = BTreeMap<u32, &'a [u8]>;

/// Some chunks of a file and the hashes that link them to the hash of the file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pieces {
    pub chunks: u32,
    pub spans: Vec<Span>,
    pub data: Vec<u8>,
    pub siblings: Vec<u8>,
}

impl Pieces {
    pub fn proof(&self) -> Proof<'_> {
        let Self { chunks, spans, data, siblings } = self;
        Proof { chunks: *chunks, spans, data, siblings }
    }

    /// Hash of the file that the pieces come from.
    pub fn root(&self) -> Result<[u8; 32]> {
        self.proof().visit(|_, _, _| {}).map(|root| to_bytes(&root))
    }
}

impl Outline {
    /// An outline that someone published. A wrong one leads to another hash than the signed one.
    pub fn new(chunks: u32, hashes: Vec<Hash>) -> Result<Self> {
        let complete = chunks > 0 && hashes.len() == chunks.div_ceil(BLOCK_CHUNKS) as usize;
        complete.then_some(Self { chunks, hashes }).ok_or(Error::MalformedProof)
    }

    pub fn of(file: &[u8]) -> Self {
        let chunks = file.len().div_ceil(CHUNK) as u32;
        let hashes = (0..).zip(file.chunks(BLOCK)).map(|(i, block)| hash_block(block, i)).collect();
        Self { chunks, hashes }
    }

    /// Cuts out the chunks that contain some bytes. `blocks` must hold all of them.
    pub fn pick(
        &self,
        blocks: &Blocks,
        bytes: impl IntoIterator<Item = Range<usize>>,
    ) -> Result<Pieces> {
        let kept: BTreeSet<u32> = bytes
            .into_iter()
            .flat_map(|range| (range.start / CHUNK) as u32..range.end.div_ceil(CHUNK) as u32)
            .collect();
        let mut data = Vec::with_capacity(kept.len() * CHUNK);
        let mut hashes = HashMap::new();
        for chunk in &kept {
            let index = chunk / BLOCK_CHUNKS;
            let block = blocks.get(&index).ok_or(Error::MissingPiece)?;
            let start = (chunk % BLOCK_CHUNKS) as usize * CHUNK;
            data.extend(
                block.get(start..block.len().min(start + CHUNK)).ok_or(Error::MissingPiece)?,
            );
            hashes.entry(index).or_insert_with(|| {
                let mut nodes = HashMap::new();
                walk(block, index * BLOCK_CHUNKS, &mut nodes);
                nodes
            });
        }
        let mut siblings = vec![];
        self.skipped(0, self.chunks, &kept, &hashes, &mut siblings);
        Ok(Pieces { chunks: self.chunks, spans: spans(kept), data, siblings })
    }

    /// Hash of a branch that is made of whole blocks.
    fn branch(&self, start: u32, end: u32) -> Hash {
        if end - start <= BLOCK_CHUNKS {
            return self.hashes[(start / BLOCK_CHUNKS) as usize];
        }
        let middle = start + left_size(end - start);
        hash_parent(&self.branch(start, middle), &self.branch(middle, end), false)
    }

    /// Adds the hashes of the branches without any kept chunk.
    fn skipped(
        &self,
        start: u32,
        end: u32,
        kept: &BTreeSet<u32>,
        hashes: &HashMap<u32, HashMap<(u32, u32), Hash>>,
        out: &mut Vec<u8>,
    ) {
        if kept.range(start..end).next().is_none() {
            let inside =
                hashes.get(&(start / BLOCK_CHUNKS)).and_then(|nodes| nodes.get(&(start, end)));
            out.extend(to_bytes(&inside.copied().unwrap_or_else(|| self.branch(start, end))));
        } else if end - start > 1 {
            let middle = start + left_size(end - start);
            self.skipped(start, middle, kept, hashes, out);
            self.skipped(middle, end, kept, hashes, out);
        }
    }
}

/// Hash of a block, from its position in the file.
pub fn hash_block(block: &[u8], index: u32) -> Hash {
    walk(block, index * BLOCK_CHUNKS, &mut HashMap::new())
}

/// Hashes a branch, and remembers the hash of each of its nodes.
fn walk(bytes: &[u8], first: u32, nodes: &mut HashMap<(u32, u32), Hash>) -> Hash {
    let chunks = bytes.len().div_ceil(CHUNK) as u32;
    let hash = if chunks <= 1 {
        hash_chunk(bytes, first, false)
    } else {
        let left = left_size(chunks);
        let (one, other) = bytes.split_at(left as usize * CHUNK);
        hash_parent(&walk(one, first, nodes), &walk(other, first + left, nodes), false)
    };
    nodes.insert((first, first + chunks), hash);
    hash
}

/// The blocks that [`Plan::new`] needs: the first one, which says where the table of the file is, and
/// everything from this table on. Copernicus writes the table after the lines, with all it leads to.
pub fn ends(first: &[u8], chunks: u32) -> Result<Vec<u32>> {
    let table = first.get(4..8).ok_or(Error::UnsupportedImage)?;
    let table = table.iter().rev().fold(0, |value, byte| value << 8 | *byte as usize);
    let last = chunks.div_ceil(BLOCK_CHUNKS);
    let tail = (table / BLOCK).max(1) as u32..last;
    Ok(once(0).chain(tail).collect())
}

/// The pieces of a calibration file that the contract reads, and where the first list of columns is.
pub fn gains(calibration: &[u8]) -> Result<(u32, Pieces)> {
    let find = |text: &[u8]| calibration.windows(text.len()).position(|found| found == text);
    let start = find(b"<pixel count").ok_or(Error::UnsupportedImage)?;
    let end = find(b"</sigmaNought").ok_or(Error::UnsupportedImage)?;
    let blocks = (0..).zip(calibration.chunks(BLOCK)).collect();
    let pieces = Outline::of(calibration).pick(&blocks, once(start..end.max(start)))?;
    Ok((start as u32, pieces))
}

/// Where a radar image shows a parcel.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    pub window: Window,
    /// Tie point at the top left of the first pixel of the window.
    pub point: u32,
    /// Bytes of the file that every transaction needs: its table and its tie points.
    common: Vec<Range<usize>>,
    /// Where the positions of the lines are written, and the position of the first one.
    lines: usize,
    first_line: usize,
    /// Pixels in a line of the image.
    across: usize,
}

impl Plan {
    /// Finds a parcel in an image. `blocks` must hold those that [`ends`] tells.
    pub fn new(
        outline: &Outline,
        blocks: &Blocks,
        tile: &[u8; 5],
        parcel: &Parcel,
    ) -> Result<Self> {
        let whole = blocks.iter().map(|(index, block)| {
            let start = *index as usize * BLOCK;
            start..start + block.len()
        });
        let pieces = outline.pick(blocks, whole)?;
        let file = VerifiedFile::new(pieces.proof(), &pieces.root()?)?;
        let image = Image::open(&file)?;
        let grid = Grid::of(tile)?;
        let finder = Finder::new(&image, &grid)?;

        let Position { east, north } = grid.corner(parcel);
        let (right, down) = (60_000 * parcel.width as i64, 60_000 * parcel.height as i64);
        let corners = [(0, 0), (right, 0), (0, down), (right, down)];
        let mut found = vec![];
        for (x, y) in corners {
            found.push(finder.find(east + x, north - y).ok_or(Error::ParcelElsewhere)?);
        }
        // Some pixels more than needed, as in the study.
        let range = |axis: fn(&(f64, f64)) -> f64, whole: u32| {
            let low = found.iter().map(axis).fold(f64::MAX, f64::min).floor() as u32;
            let high = found.iter().map(axis).fold(0.0, f64::max).ceil() as u32;
            (low.saturating_sub(2), (high + 3).min(whole))
        };
        let (top, bottom) = range(|place| place.0, image.height);
        let (left, side) = range(|place| place.1, image.width);
        let window = Window { row: top, column: left, height: bottom - top, width: side - left };
        let point = finder.cell(top, left);
        Scene { image: &image, grid, parcel: *parcel, window, point }.check()?;

        let number = |at| {
            let bytes = file.slice(at, 4)?;
            Ok::<_, Error>(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize)
        };
        let table = number(4)?;
        let fields = number(table)? & 0xffff;
        let lines = image.lines_at();
        let mut common = vec![0..8, table..table + 2 + 12 * fields];
        // The points around the whole window.
        let last = finder.cell(bottom - 1, side - 1) + POINTS_ACROSS + 1;
        for row in point / POINTS_ACROSS..=last / POINTS_ACROSS {
            let start = row * POINTS_ACROSS + point % POINTS_ACROSS;
            let end = row * POINTS_ACROSS + last % POINTS_ACROSS;
            common.push(image.point_at(start)..image.point_at(end + 1));
        }
        let first_line = number(lines + 4 * top as usize)?;
        let across = image.width as usize;
        Ok(Self { window, point, common, lines, first_line, across })
    }

    /// Bytes of the file that contain some lines, without what every transaction needs.
    pub fn bytes_of(&self, rows: Range<u32>) -> Range<usize> {
        let start = |row: u32| {
            self.first_line
                + 2 * (self.across * (row - self.window.row) as usize)
                + 2 * self.window.column as usize
        };
        start(rows.start)..start(rows.end - 1) + 2 * self.window.width as usize
    }

    /// Blocks of the file that contain some lines.
    pub fn blocks_of(&self, rows: Range<u32>) -> Range<u32> {
        let bytes = self.bytes_of(rows);
        (bytes.start / BLOCK) as u32..bytes.end.div_ceil(BLOCK) as u32
    }

    /// The pieces that prove some lines of the window.
    pub fn pieces(&self, outline: &Outline, blocks: &Blocks, rows: Range<u32>) -> Result<Pieces> {
        let bottom = self.window.row + self.window.height;
        if rows.is_empty() || rows.start < self.window.row || rows.end > bottom {
            return Err(Error::InvalidParcel);
        }
        let positions = self.lines + 4 * rows.start as usize..self.lines + 4 * rows.end as usize;
        let lines = rows.map(|row| self.bytes_of(row..row + 1));
        let common = self.common.iter().cloned().chain([positions]);
        outline.pick(blocks, common.chain(lines))
    }
}

/// Finds the pixel that shows a place.
struct Finder {
    cells: Vec<(u32, Cell)>,
}

impl Finder {
    fn new(image: &Image, grid: &Grid) -> Result<Self> {
        let rows = image.point_count / POINTS_ACROSS;
        let points = (0..rows.saturating_sub(1))
            .flat_map(|row| (0..POINTS_ACROSS - 1).map(move |column| row * POINTS_ACROSS + column));
        let cells = points.map(|point| Ok((point, image.cell(point, grid)?)));
        Ok(Self { cells: cells.collect::<Result<_>>()? })
    }

    /// First point of the cell that contains a pixel.
    fn cell(&self, row: u32, column: u32) -> u32 {
        let inside = |cell: &Cell| cell.top <= row && cell.left <= column;
        self.cells.iter().rfind(|(_, cell)| inside(cell)).map_or(0, |(point, _)| *point)
    }

    /// Line and column of a place, in millimetres.
    fn find(&self, east: i64, north: i64) -> Option<(f64, f64)> {
        self.cells.iter().find_map(|(_, cell)| {
            let (height, width) =
                ((cell.bottom - cell.top) as f64, (cell.right - cell.left) as f64);
            let place = |row: f64, column: f64| {
                let line = |row: u32| {
                    let line = cell.line(row);
                    let along = |start: i64, step: i64| {
                        (start as f64 + step as f64 * (column - 0.5)) / FINE as f64
                    };
                    (
                        along(line.start.east, line.step.east),
                        along(line.start.north, line.step.north),
                    )
                };
                let (above, below) = (line(cell.top), line(cell.bottom - 1));
                let part = (row - 0.5) / (height - 1.0);
                let between = |above: f64, below: f64| above + (below - above) * part;
                (between(above.0, below.0), between(above.1, below.1))
            };
            let (mut row, mut column) = (height / 2.0, width / 2.0);
            for _ in 0..20 {
                let here = place(row, column);
                let (down, right) = (place(row + 1.0, column), place(row, column + 1.0));
                let (a, b) = (down.0 - here.0, right.0 - here.0);
                let (c, d) = (down.1 - here.1, right.1 - here.1);
                let (x, y) = (east as f64 - here.0, north as f64 - here.1);
                let area = a * d - b * c;
                row += (d * x - b * y) / area;
                column += (a * y - c * x) / area;
            }
            let inside = (0.0..=height).contains(&row) && (0.0..=width).contains(&column);
            inside.then_some((cell.top as f64 + row, cell.left as f64 + column))
        })
    }
}
