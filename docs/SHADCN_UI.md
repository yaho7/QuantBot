# QuantBot interface

The monitoring workspace and administration use shadcn/ui with Tailwind CSS 4. The official preset `b27GcrRo` supplies Base Rhea components, Neutral light and dark tokens, Neutral charts, Lucide icons and Inter. The preset was applied using `npx shadcn@latest init --preset b27GcrRo --template vite`. Application panels and controls follow the same radius recipes as the generated Card and Button. The isolated Lyra package shares these components. QuantBot uses the generated components and theme with its existing React/Vite entry and embedded Go deployment.

Recharts renders equity curves, metrics and OHLC candles through the official shadcn Chart components. Axes use numeric coordinates. Values in chart tooltips and readouts retain the reported decimal text. Candles use the reported open, high, low and close. The range control supports pointer and keyboard operation.

Classical is the default workspace. The separately installable Lyra package replaces the monitoring home inside an isolated iframe. The host owns the navigation, administration and command confirmation. See [Theme development](THEME_DEVELOPMENT.md) for the bridge contract and ZIP build.

Registry components and theme definitions come from [shadcn/ui](https://ui.shadcn.com/docs) under MIT. QuantBot supplies its routes, data integration, layout and monitoring interactions. Base UI and Recharts carry MIT licenses. Inter uses the SIL Open Font License. Lucide ships its ISC and MIT notices. The bundled Lyra archive carries license notices in its `licenses` directory.
