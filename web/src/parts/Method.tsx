import type { World } from "../lib/world";
import { explorer, short } from "../lib/words";

export function Method({ world }: { world: World }) {
  const { reader, agreement } = world.deployment;
  return (
    <section id="method">
      <div className="intro">
        <h2>How it knows</h2>
        <p className="lead">
          Five steps, from the satellite to the money. The first four are arithmetic. Only the last
          one is a choice, and you can argue with it.
        </p>
      </div>
      <div className="body">
        <ol className="method">
          <li>
            <h3>Copernicus signs a receipt</h3>
            <p>
              For each Sentinel-2 picture, the European programme publishes a list of its files with
              their fingerprints, signed with an RSA key. The key is in the web certificate of{" "}
              <code>trace.dataspace.copernicus.eu</code>.
            </p>
          </li>
          <li>
            <h3>The contract checks the signature</h3>
            <p>
              It knows one web authority. Anyone can add a new key of Copernicus by showing its
              certificate. Nobody has to trust us for that.
            </p>
          </li>
          <li>
            <h3>You bring only the useful pieces</h3>
            <p>
              A file weighs up to 4 MB, too much for a transaction. Your browser cuts out the few
              kilobytes that show the parcel, with the BLAKE3 hashes that tie them to the whole
              file.
            </p>
          </li>
          <li>
            <h3>The contract opens the picture</h3>
            <p>
              It decodes the JPEG 2000 pieces itself and gets the same pixels as OpenJPEG, the
              reference software: we compared 7,459 image tiles.
            </p>
          </li>
          <li>
            <h3>It counts the forest</h3>
            <p>
              A pixel is forest if it reflects much more near infrared (band 8A) than short-wave
              infrared (band 12). Water in dense leaves absorbs the second one. The land counts as a
              standing forest if 70 % of its reference pixels still are.
            </p>
          </li>
        </ol>

        <h3>What it cannot do</h3>
        <ul className="limits">
          <li>
            It sees clear-cuts of a few hectares at 60 m per pixel, not a few trees taken away.
          </li>
          <li>Nobody checked the results on the ground. A dense plantation looks like a forest.</li>
          <li>Under long cloudy seasons, there may be no picture to decide with.</li>
          <li>It says nothing about who owns the land.</li>
          <li>No fund asked for it. This is a prototype on a test network.</li>
        </ul>
        <p className="source">
          Contracts: reader <a href={explorer.contract(reader.address)}>{short(reader.address)}</a>,
          agreements <a href={explorer.contract(agreement.address)}>{short(agreement.address)}</a>.
          The reader is a contract of its own: any other project can ask it what a satellite saw.
        </p>
      </div>
    </section>
  );
}
