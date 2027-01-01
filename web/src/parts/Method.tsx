import type { World } from "../lib/world";
import { explorer, short } from "../lib/words";

export function Method({ world }: { world: World }) {
  const { reader, radar, agreement } = world.deployment;
  return (
    <section id="method">
      <div className="intro">
        <h2>How it knows</h2>
        <p className="lead">
          Six steps, from the satellites to the money. Anyone can redo the first four and get the
          same result. The last two are rules that we chose, so here they are.
        </p>
      </div>
      <div className="body">
        <ol className="method">
          <li>
            <h3>Copernicus signs a receipt</h3>
            <p>
              For each photo of Sentinel-2 and each radar image of Sentinel-1, the European
              programme publishes a list of its files with their fingerprints, signed with an RSA
              key. The receipt comes with the certificate of that key, in the name of{" "}
              <code>trace.dataspace.copernicus.eu</code>.
            </p>
          </li>
          <li>
            <h3>The contract checks the signature</h3>
            <p>
              It knows the public authorities that certify the servers of Copernicus: two of
              GeoTrust and one of Let’s Encrypt. When Copernicus changes its key, anyone can show
              the new certificate, and the contract checks it. Nobody has to trust us for that.
            </p>
          </li>
          <li>
            <h3>You bring only the useful pieces</h3>
            <p>
              A photo file weighs up to 4 MB and a radar file 870 MB: too much for a transaction.
              Your computer cuts out the few kilobytes that show the parcel, with the BLAKE3 hashes
              that tie them to the whole file.
            </p>
          </li>
          <li>
            <h3>The contracts open the images</h3>
            <p>
              They decode the pieces themselves. For photos, that means JPEG 2000: the contract gets
              the same pixels as OpenJPEG, the reference software, on the 9,081 image tiles that we
              compared. For the radar, it applies the calibration of the satellite.
            </p>
          </li>
          <li>
            <h3>Each pixel is compared with itself</h3>
            <p>
              Dense leaves reflect much more near infrared (band 8A) than short-wave infrared (band
              12). Three photos of three years tell how each pixel usually looks. If it stays close
              to that, it stands. If it falls a lot, it is gone. In between, or under a cloud, the
              contract says nothing. On the radar, it compares the mean of three passes with six
              passes of the same season in earlier years.
            </p>
          </li>
          <li>
            <h3>The money follows the pixels</h3>
            <p>
              A pixel is paid if it was seen standing in the last three months of the period, or the
              month after, and never lost. A loss is forgotten if an image of the next 30 days shows
              these trees: haze passes, a cut forest does not come back in a month. The village gets
              its share, whoever proves a loss gets the bounty, and the fund gets the rest.
            </p>
          </li>
        </ol>

        <h3>What it cannot do</h3>
        <ul className="limits">
          <li>It sees cuts of a few hectares at 60 m per pixel, not a few trees taken away.</li>
          <li>
            It knows dense forests in leaf. It misses open woodland, and forests that lose their
            leaves when they have none.
          </li>
          <li>
            The radar only speaks for flat land, and only when it is sure: for about two standing
            forests out of three in our tests. Some regions had no radar for two years.
          </li>
          <li>
            A period that ends in the rainy season is hard to prove. The tool that creates
            agreements warns about it, and proposes a better month.
          </li>
          <li>
            We compared the rule with PRODES, the official deforestation map of Brazil. Nobody
            checked it on the ground, and a dense plantation looks like a forest.
          </li>
          <li>It says nothing about who owns the land.</li>
          <li>No fund asked for it. This is a prototype on a test network.</li>
        </ul>
        <p className="source">
          Contracts: photos <a href={explorer.contract(reader.address)}>{short(reader.address)}</a>,
          radar <a href={explorer.contract(radar.address)}>{short(radar.address)}</a>, agreements{" "}
          <a href={explorer.contract(agreement.address)}>{short(agreement.address)}</a>. The two
          readers are contracts of their own: any other project can ask them what a satellite saw.
        </p>
      </div>
    </section>
  );
}
