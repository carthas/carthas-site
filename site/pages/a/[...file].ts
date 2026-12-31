import type { APIRoute, GetStaticPaths } from "astro";
import { published } from "../../files.ts";

export const getStaticPaths = (() =>
  [...published].map(([file, data]) => ({ params: { file }, props: { data } }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => new Response(props.data);
