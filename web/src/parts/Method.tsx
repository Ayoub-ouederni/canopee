import type { World } from "../lib/world";
import { explorer, short } from "../lib/words";

export function Method({ world }: { world: World }) {
  const { reader, agreement } = world.deployment;
  return (
    <section id="method">
      <div className="intro">
        <h2>How it knows</h2>
        <p className="lead">
          Five steps, from the satellite to the money. Anyone can redo the first four and get the
          same result. The fifth is a rule that we chose, so here it is.
        </p>
      </div>
      <div className="body">
        <ol className="method">
          <li>
            <h3>Copernicus signs a receipt</h3>
            <p>
              For each Sentinel-2 picture, the European programme publishes a list of its files with
              their fingerprints, signed with an RSA key. The receipt comes with the certificate of
              that key, in the name of <code>trace.dataspace.copernicus.eu</code>.
            </p>
          </li>
          <li>
            <h3>The contract checks the signature</h3>
            <p>
              It knows the two authorities that certify the servers of Copernicus: GeoTrust and
              Let’s Encrypt. When Copernicus changes its key, anyone can show the new certificate,
              and the contract checks it. Nobody has to trust us for that.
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
              reference software: we compared 9,081 image tiles. Looking at 29 hectares takes an
              eighth to a half of what one transaction may compute.
            </p>
          </li>
          <li>
            <h3>It counts the forest</h3>
            <p>
              A pixel is forest if it reflects much more near infrared (band 8A) than short-wave
              infrared (band 12). Water in dense leaves absorbs the second one. The land counts as a
              standing forest if 70 % of its reference pixels still are. A loss only counts in the
              season of the references, because trees can be bare in winter, and every period ends
              in that season.
            </p>
          </li>
        </ol>

        <h3>What it cannot do</h3>
        <ul className="limits">
          <li>
            It sees clear-cuts of a few hectares at 60 m per pixel, not a few trees taken away.
          </li>
          <li>
            It knows dense forests in leaf. It misses open woodland, and forests that lose their
            leaves when they have none.
          </li>
          <li>Nobody checked the results on the ground. A dense plantation looks like a forest.</li>
          <li>
            If clouds hide the land during the whole period, there is no answer: the village keeps
            its advance, and the rest goes back to the fund.
          </li>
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
