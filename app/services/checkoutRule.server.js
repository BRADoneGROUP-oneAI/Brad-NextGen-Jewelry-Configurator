const HANDLE = "ring-check";

const RULES = `#graphql
  query RingChecks {
    validations(first: 50) {
      nodes { id enabled shopifyFunction { id app { id } } }
    }
    currentAppInstallation { app { id } }
  }`;

const ADD = `#graphql
  mutation AddRingCheck($validation: ValidationCreateInput!) {
    validationCreate(validation: $validation) {
      validation { id enabled }
      userErrors { field message code }
    }
  }`;

const ENABLE = `#graphql
  mutation EnableRingCheck($id: ID!, $validation: ValidationUpdateInput!) {
    validationUpdate(id: $id, validation: $validation) {
      validation { id enabled }
      userErrors { field message code }
    }
  }`;

async function findRule(gql) {
  const data = await gql(RULES);
  const appId = data.currentAppInstallation.app.id;
  return (
    data.validations.nodes.find(
      (rule) => rule.shopifyFunction?.app?.id === appId,
    ) ?? null
  );
}

export const ruleIsOn = async (gql) => Boolean((await findRule(gql))?.enabled);

// Switches on the checkout rule that keeps each ring and its diamond together.
export async function turnOnRule(gql) {
  const rule = await findRule(gql);
  if (rule?.enabled) return;
  const result = rule
    ? (await gql(ENABLE, { id: rule.id, validation: { enable: true } }))
        .validationUpdate
    : (
        await gql(ADD, {
          validation: {
            title: "Ring builder: keep each ring complete",
            functionHandle: HANDLE,
            enable: true,
            // A fault in the rule must never stop a store from selling
            blockOnFailure: false,
          },
        })
      ).validationCreate;
  if (result.userErrors.length) throw new Error(result.userErrors[0].message);
}
