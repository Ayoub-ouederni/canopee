//! Reads parcels in a radar image as the contract does, through proofs of its pieces, and prints
//! their levels in hundredths of a decibel. `tools/python/radar_check.py` compares them with GDAL.
//!
//! Usage: radar_levels <image.tiff> <calibration.xml> <tile> <side> < "column row" lines

use canopee_core::blake3::VerifiedFile;
use canopee_core::parcel::Parcel;
use canopee_core::radar::level::{Scene, Sums};
use canopee_core::radar::{calibration, ground::Grid, tiff::Image};
use canopee_prover::radar::{ends, gains, Blocks, Outline, Plan, BLOCK};
use std::io::{stdin, Read};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let [image, scale, tile, side] = &arguments[..] else { return Err("four arguments".into()) };
    let (image, scale) = (std::fs::read(image)?, std::fs::read(scale)?);
    let tile: &[u8; 5] = tile.as_bytes().try_into()?;
    let side = side.parse()?;
    let name = |error| format!("{error:?}");
    let outline = Outline::of(&image);
    let blocks: Blocks = (0..).zip(image.chunks(BLOCK)).collect();
    let ends = ends(&image, outline.chunks)
        .map_err(name)?
        .into_iter()
        .map(|index| (index, blocks[&index]))
        .collect();
    let (at, picked) = gains(&scale).map_err(name)?;

    let mut text = String::new();
    stdin().read_to_string(&mut text)?;
    for place in text.lines() {
        let numbers: Result<Vec<u32>, _> = place.split_whitespace().map(str::parse).collect();
        let [column, row] = numbers?[..] else { return Err("two numbers".into()) };
        let parcel = Parcel { column, row, width: side, height: side };
        let read = || -> canopee_core::Result<(String, usize, usize)> {
            let grid = Grid::of(tile)?;
            let plan = Plan::new(&outline, &ends, tile, &parcel)?;
            let window = plan.window;
            let rows = window.row..window.row + window.height;
            let pieces = plan.pieces(&outline, &blocks, rows.clone())?;
            let file = VerifiedFile::new(pieces.proof(), &pieces.root()?)?;
            let scale = VerifiedFile::new(picked.proof(), &picked.root()?)?;
            let columns = window.column..window.column + window.width;
            let factors = calibration::factors(&scale, at as usize, columns)?;
            let image = Image::open(&file)?;
            let scene = Scene { image: &image, grid, parcel, window, point: plan.point };
            scene.check()?;
            let mut sums = Sums::new(&parcel);
            sums.add(&scene, rows, &factors)?;
            let levels: Vec<String> = sums.levels().map(|level| level.to_string()).collect();
            let text = format!("{} {}", sums.view(), levels.join(" "));
            Ok((text, pieces.data.len() + pieces.siblings.len(), picked.data.len()))
        };
        match read() {
            Ok((levels, bytes, scale)) => println!("{column} {row} {bytes} {scale} {levels}"),
            Err(error) => println!("{column} {row} {error:?}"),
        }
    }
    Ok(())
}
