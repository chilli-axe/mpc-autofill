import Head from "next/head";

import { ProjectName } from "@/common/constants";
import { NoBackendDefault } from "@/components/NoBackendDefault";
import ProjectEditor from "@/components/ProjectEditor";
import { ProjectContainer } from "@/features/ui/Layout";
import { useAnyBackendConfigured } from "@/store/slices/backendSlice";

function ProjectEditorOrDefault() {
  const anyBackendConfigured = useAnyBackendConfigured();
  return anyBackendConfigured ? (
    <ProjectEditor />
  ) : (
    <ProjectContainer gutter={0}>
      <NoBackendDefault requirement="any" />
    </ProjectContainer>
  );
}

export default function Editor() {
  return (
    <>
      <Head>
        <title>Edit MPC Project</title>{" "}
        {/* TODO: set this to the project title */}
        <meta
          name="description"
          content={`${ProjectName}&apos;'s rich project editor.`}
        />
      </Head>
      <ProjectEditorOrDefault />
    </>
  );
}
