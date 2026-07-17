import dns from "dns";
import { env } from "./env";

type MongoMode = "local" | "development" | "production";

export interface MongoConfig {
  dnsOverrideEnabled: boolean;
  host: string;
  mode: MongoMode;
  uri: string;
  variableName: "MONGODB_URI_LOCAL" | "MONGODB_URI";
}

const isSrvUri = (uri: string) => uri.startsWith("mongodb+srv://");

const getMongoHost = (uri: string) => {
  try {
    const parsed = new URL(uri);
    return parsed.hostname || "unknown";
  } catch {
    const withoutProtocol = uri.replace(/^[^:]+:\/\//, "");
    const withoutAuth = withoutProtocol.includes("@")
      ? withoutProtocol.slice(withoutProtocol.lastIndexOf("@") + 1)
      : withoutProtocol;

    return withoutAuth.split(/[/?]/)[0].split(",")[0] || "unknown";
  }
};

const getConfiguredDnsServers = () =>
  (process.env.MONGODB_DNS_SERVERS || "8.8.8.8,1.1.1.1")
    .split(",")
    .map((server) => server.trim())
    .filter(Boolean);

const configureDevelopmentDns = (uri: string) => {
  if (env.isProduction || !isSrvUri(uri)) {
    return false;
  }

  if (typeof dns.setDefaultResultOrder === "function") {
    dns.setDefaultResultOrder("ipv4first");
  }

  const dnsServers = getConfiguredDnsServers();

  if (dnsServers.length > 0) {
    dns.setServers(dnsServers);
  }

  return true;
};

export const getMongoConfig = (): MongoConfig => {
  if (env.isProduction) {
    const uri = process.env.MONGODB_URI;

    if (!uri) {
      throw new Error(
        "Production MongoDB configuration is missing. Set MONGODB_URI in Render."
      );
    }

    return {
      dnsOverrideEnabled: false,
      host: getMongoHost(uri),
      mode: "production",
      uri,
      variableName: "MONGODB_URI",
    };
  }

  const localUri = process.env.MONGODB_URI_LOCAL;
  const developmentUri = process.env.MONGODB_URI;
  const uri = localUri || developmentUri;

  if (!uri) {
    throw new Error(
      "Development MongoDB configuration is missing. Set MONGODB_URI_LOCAL in .env.local or .env.development."
    );
  }

  return {
    dnsOverrideEnabled: configureDevelopmentDns(uri),
    host: getMongoHost(uri),
    mode: localUri ? "local" : "development",
    uri,
    variableName: localUri ? "MONGODB_URI_LOCAL" : "MONGODB_URI",
  };
};
