import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const NWS_API_BASE = "https://api.weather.gov";
const OPEN_METEO_BASE = "https://api.open-meteo.com/v1/forecast";
const USER_AGENT = "weather-app/1.0";

// Helper function for making NWS API requests
async function makeNWSRequest<T>(url: string): Promise<T | null> {
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: "application/geo+json",
  };

  try {
    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    return (await response.json()) as T;
  } catch (error) {
    console.error("Error making NWS request:", error);
    return null;
  }
}

// Helper function for making Open-Meteo requests
async function makeOpenMeteoRequest<T>(url: string): Promise<T | null> {
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
  };

  try {
    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    return (await response.json()) as T;
  } catch (error) {
    console.error("Error making Open-Meteo request:", error);
    return null;
  }
}

interface AlertFeature {
  properties: {
    event?: string;
    areaDesc?: string;
    severity?: string;
    status?: string;
    headline?: string;
  };
}

// Format alert data
function formatAlert(feature: AlertFeature): string {
  const props = feature.properties;
  return [
    `Event: ${props.event || "Unknown"}`,
    `Area: ${props.areaDesc || "Unknown"}`,
    `Severity: ${props.severity || "Unknown"}`,
    `Status: ${props.status || "Unknown"}`,
    `Headline: ${props.headline || "No headline"}`,
    "---",
  ].join("\n");
}

interface ForecastPeriod {
  name?: string;
  temperature?: number;
  temperatureUnit?: string;
  windSpeed?: string;
  windDirection?: string;
  shortForecast?: string;
}

interface AlertsResponse {
  features: AlertFeature[];
}

interface PointsResponse {
  properties: {
    forecast?: string;
  };
}

interface ForecastResponse {
  properties: {
    periods: ForecastPeriod[];
  };
}

// Create server instance
const server = new McpServer({
  name: "weather",
  version: "1.0.0",
});

// Register weather tools
server.tool(
  "get-alerts",
  "Get weather alerts for a state",
  {
    state: z.string().length(2).describe("Two-letter state code (e.g. CA, NY)"),
  },
  async ({ state }) => {
    const stateCode = state.toUpperCase();
    const alertsUrl = `${NWS_API_BASE}/alerts?area=${stateCode}`;
    const alertsData = await makeNWSRequest<AlertsResponse>(alertsUrl);

    if (!alertsData) {
      return {
        content: [
          {
            type: "text",
            text: "Failed to retrieve alerts data",
          },
        ],
      };
    }

    const features = alertsData.features || [];
    if (features.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: `No active alerts for ${stateCode}`,
          },
        ],
      };
    }

    const formattedAlerts = features.map(formatAlert);
    const alertsText = `Active alerts for ${stateCode}:\n\n${formattedAlerts.join("\n")}`;

    return {
      content: [
        {
          type: "text",
          text: alertsText,
        },
      ],
    };
  },
);

server.tool(
  "get-forecast",
  "Get weather forecast for a location",
  {
    latitude: z.number().min(-90).max(90).describe("Latitude of the location"),
    longitude: z
      .number()
      .min(-180)
      .max(180)
      .describe("Longitude of the location"),
  },
  async ({ latitude, longitude }) => {
    // Use Open-Meteo global API for current weather + humidity/precipitation hourly
    const url = `${OPEN_METEO_BASE}?latitude=${latitude}&longitude=${longitude}&current_weather=true&hourly=relativehumidity_2m,precipitation`;

    type OpenMeteoResponse = {
      latitude?: number;
      longitude?: number;
      current_weather?: {
        temperature: number;
        windspeed: number;
        winddirection: number;
        weathercode: number;
        time: string;
      };
      hourly?: {
        time?: string[];
        relativehumidity_2m?: number[];
        precipitation?: number[];
      };
      hourly_units?: {
        relativehumidity_2m?: string;
        precipitation?: string;
      };
    };

    const data = await makeOpenMeteoRequest<OpenMeteoResponse>(url);
    if (!data || !data.current_weather) {
      return {
        content: [
          {
            type: "text",
            text: `Failed to retrieve current weather for coordinates: ${latitude}, ${longitude}.`,
          },
        ],
      };
    }

    const cw = data.current_weather;
    // Try to find matching hourly index for humidity/precipitation
    let humidity: string | number = "Unknown";
    let precipitation: string | number = "Unknown";

    const times = data.hourly?.time || [];
    const idx = times.indexOf(cw.time);
    if (idx >= 0) {
      if (data.hourly?.relativehumidity_2m && data.hourly.relativehumidity_2m[idx] != null) {
        humidity = data.hourly.relativehumidity_2m[idx];
      }
      if (data.hourly?.precipitation && data.hourly.precipitation[idx] != null) {
        precipitation = data.hourly.precipitation[idx];
      }
    }

    const forecastText = [
      `Forecast for ${latitude}, ${longitude}:`,
      `Time: ${cw.time}`,
      `Temperature: ${cw.temperature} °C`,
      `Wind: ${cw.windspeed} km/h at ${cw.winddirection}°`,
      `Humidity: ${humidity}${typeof humidity === 'number' ? '%' : ''}`,
      `Precipitation: ${precipitation}${typeof precipitation === 'number' ? ' mm' : ''}`,
    ].join("\n");

    return {
      content: [
        {
          type: "text",
          text: forecastText,
        },
      ],
    };
  },
);

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Weather MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});