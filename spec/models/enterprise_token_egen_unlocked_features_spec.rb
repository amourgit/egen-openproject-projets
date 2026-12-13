# frozen_string_literal: true

#-- copyright
# OpenProject is an open source project management software.
# Copyright (C) the OpenProject GmbH
#
# This program is free software; you can redistribute it and/or
# modify it under the terms of the GNU General Public License version 3.
#
# See COPYRIGHT and LICENSE files for more details.
#++

require "spec_helper"

# EGEN: features an operator switches on by environment instead of an Enterprise token.
RSpec.describe EnterpriseToken, ".allows_to?" do
  context "without EGEN_UNLOCKED_FEATURES" do
    it "denies Enterprise features when there is no token" do
      expect(described_class.allows_to?(:sso_auth_providers)).to be(false)
      expect(described_class.allows_to?(:ldap_groups)).to be(false)
    end
  end

  context "with EGEN_UNLOCKED_FEATURES=sso_auth_providers" do
    it "allows the named feature only" do
      with_env("EGEN_UNLOCKED_FEATURES" => "sso_auth_providers") do
        expect(described_class.allows_to?(:sso_auth_providers)).to be(true)
        expect(described_class.allows_to?("sso_auth_providers")).to be(true)
        expect(described_class.allows_to?(:ldap_groups)).to be(false)
        expect(described_class.allows_to?(:scim_api)).to be(false)
      end
    end
  end

  context "with several features, spaces and empty items" do
    it "allows each of them and nothing else" do
      with_env("EGEN_UNLOCKED_FEATURES" => " sso_auth_providers , ,ldap_groups,") do
        expect(described_class.allows_to?(:sso_auth_providers)).to be(true)
        expect(described_class.allows_to?(:ldap_groups)).to be(true)
        expect(described_class.allows_to?(:custom_actions)).to be(false)
      end
    end
  end

  context "when the variable only contains part of a feature name" do
    it "does not match by prefix" do
      with_env("EGEN_UNLOCKED_FEATURES" => "sso_auth") do
        expect(described_class.allows_to?(:sso_auth_providers)).to be(false)
      end
    end
  end
end
