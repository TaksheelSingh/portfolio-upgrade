import { ReliefRevealHero } from "./ReliefRevealHero";
import "./relief-reveal-hero.css";

// const ART = "/plaster.webp";
const ART = "/uploaded_media_1796375486617.webp";

// const NAV = [
//   ["WORK", "MATERIALS", "JOURNAL"],
//   ["STUDIO", "PROCESS", "CONTACT"],
// ];

export function ReliefRevealHeroDemo() {
  return (
    <ReliefRevealHero image={ART} color="#d6d5d3" className="tds-rrh-demo">
      {/* <header className="tds-rrh-demo__header"> */}
        {/*
        <a href="#" className="tds-rrh-demo__logo" aria-label="SKLPT Studios home">
          SKLPT
        </a>
        */}
        {/* <nav className="tds-rrh-demo__nav" aria-label="Main"> */}
          {/*
          <div className="tds-rrh-demo__links">
            {NAV.map((column) => (
              <ul key={column[0]}>
                {column.map((item) => (
                  <li key={item}>
                    <a href="#">{item}</a>
                  </li>
                ))}
              </ul>
            ))}
          </div>
          */}
          {/*
          <button type="button" className="tds-rrh-demo__menu" aria-label="Open menu">
            <svg width="61" height="32" viewBox="0 0 61 32" fill="none" aria-hidden="true">
              <path d="M8 9H53M8 23H53" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
          */}
        {/* </nav> */}
      {/* </header> */}

      <div className="tds-rrh-demo__bottom">
        <div className="tds-rrh-demo__mark">
          {/*
          <h1 className="tds-rrh-demo__title">SKLPT</h1>
          <p className="tds-rrh-demo__sub">STUDIOS</p>
          */}
          <h1 className="tds-rrh-demo__title">
            TAKSHEEL
            <br />
            SINGH RAWAT
          </h1>
        </div>
        <div className="tds-rrh-demo__aside">
          {/* <p>Plaster walls cast by hand. Move across the surface and the relief rises to meet you.</p> */}
          <p>Software shaped with care and intent. Move across the surface to reveal what lies beneath.</p>
          {/*
          <a href="#" className="tds-rrh-demo__cta">
            START A PROJECT
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 19 19 6M6.52 6H19v12.48" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
          */}
          <a
            href="https://github.com/TaksheelSingh/TaksheelSingh-portfolio"
            target="_blank"
            rel="noopener noreferrer"
            className="tds-rrh-demo__cta"
          >
            TaksheelSingh-portfolio
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 19 19 6M6.52 6H19v12.48" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        </div>
      </div>
    </ReliefRevealHero>
  );
}
