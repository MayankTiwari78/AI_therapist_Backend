import dotenv from "dotenv";
import { generateGeminiText } from "../src/utils/gemini";

dotenv.config();

async function test() {
  try {
    const response = await generateGeminiText("Say hello in one sentence");

    console.log("SUCCESS:");
    console.log(response);
  } catch (error) {
    console.error("ERROR:");
    console.error(error);
  }
}

test();
